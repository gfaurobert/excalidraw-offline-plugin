#include "bridge.h"
#include "control_socket.h"
#include "file_watch.h"
#include "host_app.h"
#include "recent_store.h"
#include "scheme_handler.h"
#include "theme_apply.h"

#include <QCommandLineParser>
#include <QCoreApplication>
#include <QDir>
#include <QFileInfo>
#include <QGuiApplication>
#include <QIcon>
#include <QJsonObject>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickWebEngineProfile>
#include <QTextStream>
#include <QWebEngineUrlScheme>
#include <QtWebEngineQuick/qtwebenginequickglobal.h>

static void registerExoffScheme() {
  QWebEngineUrlScheme scheme("exoff");
  scheme.setSyntax(QWebEngineUrlScheme::Syntax::Host);
  scheme.setFlags(QWebEngineUrlScheme::SecureScheme | QWebEngineUrlScheme::LocalScheme |
                  QWebEngineUrlScheme::CorsEnabled);
  QWebEngineUrlScheme::registerScheme(scheme);
}

int main(int argc, char *argv[]) {
  registerExoffScheme();
  QtWebEngineQuick::initialize();

  ExoffApplication app(argc, argv);
  QCoreApplication::setApplicationName("omarchy-excalidraw");
  QGuiApplication::setDesktopFileName("omarchy-excalidraw");
  const QString relIcon = QFileInfo(QCoreApplication::applicationDirPath() + "/../../assets/icon.png").absoluteFilePath();
  const QString iconPath = QFileInfo::exists(relIcon) ? relIcon : QString(EXOFF_ASSETS_DIR) + "/icon.png";
  if (QFileInfo::exists(iconPath)) app.setWindowIcon(QIcon(iconPath));

  QCommandLineParser parser;
  parser.addHelpOption();
  QCommandLineOption fileOpt("file", "Open an existing .excalidraw file", "absolute-path");
  QCommandLineOption newOpt("new", "Open a blank untitled canvas");
  QCommandLineOption socketOpt("control-socket", "Unix socket path", "path");
  QCommandLineOption themeOpt("theme-file", "Resolved theme JSON path", "path");
  QCommandLineOption selfTestOpt("self-test", "Initialize WebEngine and exit");
  parser.addOption(fileOpt);
  parser.addOption(newOpt);
  parser.addOption(socketOpt);
  parser.addOption(themeOpt);
  parser.addOption(selfTestOpt);
  parser.process(app);

  QTextStream err(stderr);
  if (parser.isSet(selfTestOpt)) return 0;

  if (!parser.isSet(socketOpt) || !parser.isSet(themeOpt)) {
    err << "omarchy-excalidraw requires --control-socket and --theme-file\n";
    return 2;
  }
  if (parser.isSet(fileOpt) && parser.isSet(newOpt)) {
    err << "use either --file or --new\n";
    return 2;
  }

  QString filePath = parser.value(fileOpt);
  if (!filePath.isEmpty()) {
    const QFileInfo info(filePath);
    if (!info.isAbsolute() || !info.exists() || !info.isReadable()) {
      err << "cannot read drawing: " << filePath << '\n';
      return 1;
    }
    const QString canonical = info.canonicalFilePath();
    if (!canonical.isEmpty()) filePath = canonical;
  }

  exoff::migrateIfNeeded(exoff::defaultConfigDir(), exoff::legacyConfigDir());

  SchemeHandler scheme;
  const QString frontendDist = QFileInfo(QCoreApplication::applicationDirPath() + "/../../frontend/dist").absoluteFilePath();
  scheme.setAppRoot(QDir(frontendDist).exists() ? frontendDist : QString(EXOFF_FRONTEND_DIST));
  QQuickWebEngineProfile::defaultProfile()->installUrlSchemeHandler("exoff", &scheme);

  FileWatch watch;
  ThemeApply theme;
  const QString themeFilePath = parser.value(themeOpt);
  theme.loadFile(themeFilePath);
  const QString omarchyCurrentDir = QDir::homePath() + QStringLiteral("/.local/state/omarchy/current");
  const bool isDefaultRuntimeTheme = themeFilePath.endsWith(QStringLiteral("/gfaurobert.excalidraw-offline/theme.json"));
  theme.watchOmarchyStateDir(omarchyCurrentDir, isDefaultRuntimeTheme);
  ControlSocket socket;
  if (!socket.listen(parser.value(socketOpt))) {
    err << "cannot listen on control socket\n";
    return 1;
  }

  ExoffBridge bridge(&scheme, &watch, &theme, &socket);
  bridge.setLaunch(filePath, parser.isSet(newOpt));

  QQmlApplicationEngine engine;
  engine.rootContext()->setContextProperty("exoffBridge", &bridge);
  engine.rootContext()->setContextProperty("exoffTheme", &theme);
  engine.rootContext()->setContextProperty("exoffScheme", &scheme);
  engine.rootContext()->setContextProperty("launchFile", filePath);
  engine.rootContext()->setContextProperty("launchNew", parser.isSet(newOpt));
  const QString relQml = QFileInfo(QCoreApplication::applicationDirPath() + "/../qml/HostWindow.qml").absoluteFilePath();
  const QString qmlPath = QFileInfo::exists(relQml)
      ? relQml
      : QFileInfo(QString(EXOFF_QML_DIR) + "/HostWindow.qml").absoluteFilePath();
  engine.load(QUrl::fromLocalFile(qmlPath));
  if (engine.rootObjects().isEmpty()) {
    err << "failed to load HostWindow.qml\n";
    return 1;
  }

  QObject::connect(&bridge, &ExoffBridge::closeRequested, &app, &QGuiApplication::quit);
  const int rc = app.exec();
  QJsonObject closed;
  closed.insert("event", "closed");
  closed.insert("pid", QCoreApplication::applicationPid());
  socket.sendEvent(closed);
  return rc;
}
