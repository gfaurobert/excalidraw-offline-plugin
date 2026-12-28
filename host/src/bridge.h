#pragma once

#include "control_socket.h"
#include "file_watch.h"
#include "scheme_handler.h"
#include "theme_apply.h"

#include <QObject>
#include <QWidget>

class ExoffBridge : public QObject {
  Q_OBJECT
public:
  ExoffBridge(SchemeHandler *scheme, FileWatch *watch, ThemeApply *theme, ControlSocket *socket, QObject *parent = nullptr);

  Q_INVOKABLE QString readScene(const QString &path);
  Q_INVOKABLE QString writeScene(const QString &path, const QString &sceneJson);
  Q_INVOKABLE QString autosaveScene(const QString &path, const QString &sceneJson);
  Q_INVOKABLE QString pickOpen();
  Q_INVOKABLE QString pickSave(const QString &suggestedPath);
  Q_INVOKABLE QString pickExport(const QString &suggestedPath, const QString &format);
  Q_INVOKABLE QString writeExport(const QString &path, const QString &base64, const QString &format);
  Q_INVOKABLE QString confirmUnsaved(const QString &filename);
  Q_INVOKABLE QString listRecent();
  Q_INVOKABLE QString touchRecent(const QString &path);
  Q_INVOKABLE QString removeRecent(const QString &path);
  Q_INVOKABLE QString readLibrary();
  Q_INVOKABLE QString writeLibrary(const QString &libraryJson);
  Q_INVOKABLE QString setWindowTitle(const QString &title);
  Q_INVOKABLE QString log(const QString &level, const QString &message);
  Q_INVOKABLE QString closeWindow();
  Q_INVOKABLE QString ready();
  Q_INVOKABLE QString diskSha256(const QString &path);
  Q_INVOKABLE QString setDocumentPath(const QString &path);
  Q_INVOKABLE QString beginUntitled();
  Q_INVOKABLE QString appInfo();
  Q_INVOKABLE QString pickFolder();
  Q_INVOKABLE QString installSkill(const QString &targetsJson);
  Q_INVOKABLE QString reportDrawEvent(const QString &eventJson);

  void setLaunch(const QString &filePath, bool startNew);
  QString launchFile() const { return launchFile_; }
  bool launchNew() const { return launchNew_; }
  QString currentPath() const { return currentPath_; }
  QString currentKind() const;

signals:
  void themeChanged(const QString &themeJson);
  void fileChanged(const QString &payloadJson);
  void assetChanged(const QString &payloadJson);
  void controlCommand(const QString &payloadJson);
  void titleChanged(const QString &title);
  void closeRequested();
  void focusRequested();

public slots:
  void handleControlCommand(const QJsonObject &command);
  void emitReady();
  void reloadTheme();

private:
  QString jsonOk(const QJsonObject &object) const;
  QString jsonError(const QString &error) const;
  void applyDocumentPath(const QString &path);

  SchemeHandler *scheme_;
  FileWatch *watch_;
  ThemeApply *theme_;
  ControlSocket *socket_;
  QString launchFile_;
  bool launchNew_ = false;
  QString currentPath_;
  bool frontendReady_ = false;
};
