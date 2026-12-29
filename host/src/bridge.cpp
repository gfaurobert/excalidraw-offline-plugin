#include "bridge.h"
#include "recent_store.h"
#include "scene_io.h"
#include "stroke_validate.h"
#include "exoff_limits.h"

#include <QCoreApplication>
#include <QDialog>
#include <QDir>
#include <QDirIterator>
#include <QJsonArray>
#include <QCoreApplication>
#include <QFile>
#include <QFileDialog>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QJsonValue>
#include <QMessageBox>
#include <QTextStream>

ExoffBridge::ExoffBridge(SchemeHandler *scheme, FileWatch *watch, ThemeApply *theme, ControlSocket *socket, QObject *parent)
    : QObject(parent), scheme_(scheme), watch_(watch), theme_(theme), socket_(socket) {
  connect(theme_, &ThemeApply::themeJsonChanged, this, [this]() { emit themeChanged(theme_->themeJson()); });
  connect(watch_, &FileWatch::fileChanged, this, [this](const QString &path, const QString &sha256) {
    QTextStream(stderr) << "exoff: fileChanged " << path << " " << sha256.left(12) << Qt::endl;
    QJsonObject payload;
    payload.insert("path", path);
    payload.insert("sha256", sha256);
    emit fileChanged(QString::fromUtf8(QJsonDocument(payload).toJson(QJsonDocument::Compact)));
  });
  connect(watch_, &FileWatch::assetChanged, this, [this](const QString &path) {
    QJsonObject payload;
    payload.insert("path", path);
    emit assetChanged(QString::fromUtf8(QJsonDocument(payload).toJson(QJsonDocument::Compact)));
  });
  connect(socket_, &ControlSocket::clientConnected, this, &ExoffBridge::emitReady);
  connect(socket_, &ControlSocket::commandReceived, this, &ExoffBridge::handleControlCommand);
}

QString ExoffBridge::jsonOk(const QJsonObject &object) const {
  QJsonObject out = object;
  out.insert("ok", true);
  return QString::fromUtf8(QJsonDocument(out).toJson(QJsonDocument::Compact));
}

QString ExoffBridge::jsonError(const QString &error) const {
  QJsonObject out;
  out.insert("ok", false);
  out.insert("error", error);
  return QString::fromUtf8(QJsonDocument(out).toJson(QJsonDocument::Compact));
}

void ExoffBridge::setLaunch(const QString &filePath, bool startNew) {
  launchFile_ = filePath;
  launchNew_ = startNew;
}

QString ExoffBridge::currentKind() const {
  if (!currentPath_.isEmpty()) return "file";
  if (launchNew_) return "untitled";
  return "start";
}

void ExoffBridge::applyDocumentPath(const QString &path) {
  if (!path.isEmpty() && path == currentPath_) {
    watch_->reattach();
    return;
  }
  currentPath_ = path;
  if (path.isEmpty()) {
    watch_->clear();
    scheme_->setAssetRoot(QString());
  } else {
    watch_->watchDocument(path);
    scheme_->setAssetRoot(QFileInfo(path).absolutePath() + "/assets");
  }
  QJsonObject event;
  event.insert("event", "pathChanged");
  event.insert("kind", currentKind());
  if (path.isEmpty()) event.insert("path", QJsonValue::Null);
  else event.insert("path", path);
  socket_->sendEvent(event);
}

QString ExoffBridge::readScene(const QString &path) {
  const auto result = exoff::readScene(path);
  if (!result.ok) return jsonError(result.error);
  applyDocumentPath(QFileInfo(path).canonicalFilePath().isEmpty() ? QFileInfo(path).absoluteFilePath() : QFileInfo(path).canonicalFilePath());
  watch_->setLastWrittenSha256(result.sha256);
  exoff::touchRecent(exoff::defaultConfigDir(), currentPath_);
  return QString::fromUtf8(result.payloadJson);
}

QString ExoffBridge::writeScene(const QString &path, const QString &sceneJson) {
  const auto result = exoff::writeScene(path, sceneJson.toUtf8());
  if (!result.ok) return jsonError(result.error);
  applyDocumentPath(QFileInfo(path).canonicalFilePath().isEmpty() ? QFileInfo(path).absoluteFilePath() : QFileInfo(path).canonicalFilePath());
  watch_->setLastWrittenSha256(result.sha256);
  exoff::touchRecent(exoff::defaultConfigDir(), currentPath_);
  QJsonObject out;
  out.insert("sha256", result.sha256);
  return jsonOk(out);
}

QString ExoffBridge::autosaveScene(const QString &path, const QString &sceneJson) {
  const auto result = exoff::autosaveScene(path, sceneJson.toUtf8(), watch_->lastWrittenSha256());
  if (result.conflict) {
    QJsonObject payload;
    payload.insert("path", path);
    payload.insert("sha256", result.sha256);
    emit fileChanged(QString::fromUtf8(QJsonDocument(payload).toJson(QJsonDocument::Compact)));
    QJsonObject out;
    out.insert("ok", false);
    out.insert("conflict", true);
    out.insert("error", result.error);
    out.insert("sha256", result.sha256);
    return QString::fromUtf8(QJsonDocument(out).toJson(QJsonDocument::Compact));
  }
  if (!result.ok) return jsonError(result.error);
  watch_->setLastWrittenSha256(result.sha256);
  QJsonObject out;
  out.insert("sha256", result.sha256);
  return jsonOk(out);
}

QString ExoffBridge::pickOpen() {
  const QString path = QFileDialog::getOpenFileName(nullptr, "Open drawing", QDir::homePath(), "Excalidraw (*.excalidraw)");
  if (path.isEmpty()) {
    QJsonObject out;
    out.insert("cancelled", true);
    return jsonOk(out);
  }
  QJsonObject out;
  out.insert("path", path);
  out.insert("cancelled", false);
  return jsonOk(out);
}

QString ExoffBridge::pickSave(const QString &suggestedPath) {
  QFileDialog dialog(nullptr, QStringLiteral("Save drawing"), suggestedPath, QStringLiteral("Excalidraw (*.excalidraw)"));
  dialog.setAcceptMode(QFileDialog::AcceptSave);
  dialog.setFileMode(QFileDialog::AnyFile);
  dialog.setDefaultSuffix(QStringLiteral("excalidraw"));
  QString path;
  if (dialog.exec() == QDialog::Accepted) path = dialog.selectedFiles().value(0);
  if (!path.isEmpty() && !path.endsWith(QLatin1String(".excalidraw"), Qt::CaseInsensitive)) {
    path += QLatin1String(".excalidraw");
  }
  if (path.isEmpty()) {
    QJsonObject out;
    out.insert("cancelled", true);
    return jsonOk(out);
  }
  QJsonObject out;
  out.insert("path", path);
  out.insert("cancelled", false);
  return jsonOk(out);
}

QString ExoffBridge::pickExport(const QString &suggestedPath, const QString &format) {
  const QString filter = format == "svg" ? "SVG (*.svg)" : "PNG (*.png)";
  const QString extension = format == "svg" ? QStringLiteral("svg") : QStringLiteral("png");
  QString name = QFileInfo(suggestedPath).fileName().trimmed();
  if (name.isEmpty() || name == QLatin1String(".") || name == QLatin1String("..")) {
    if (!currentPath_.isEmpty()) name = QFileInfo(currentPath_).completeBaseName() + QLatin1Char('.') + extension;
    else name = QStringLiteral("Untitled.") + extension;
  }
  if (!name.endsWith(QLatin1Char('.') + extension, Qt::CaseInsensitive)) name += QLatin1Char('.') + extension;
  // Excalidraw names exports from the scene title, which stays "Untitled-…" even after the file is saved.
  if (name.startsWith(QLatin1String("Untitled"), Qt::CaseInsensitive) && !currentPath_.isEmpty()) {
    const QString base = QFileInfo(currentPath_).completeBaseName();
    if (!base.isEmpty()) name = base + QLatin1Char('.') + extension;
  }
  QString suggested = name;
  if (QFileInfo(suggestedPath).isAbsolute()) {
    suggested = suggestedPath;
  } else if (!currentPath_.isEmpty()) {
    suggested = QFileInfo(currentPath_).dir().filePath(name);
  } else {
    const QString downloads = QDir::home().filePath(QStringLiteral("Downloads"));
    suggested = QDir(downloads).exists() ? QDir(downloads).filePath(name) : QDir::home().filePath(name);
  }
  QFileDialog dialog(nullptr, QStringLiteral("Export"), suggested, filter);
  dialog.setAcceptMode(QFileDialog::AcceptSave);
  dialog.setFileMode(QFileDialog::AnyFile);
  dialog.setDefaultSuffix(extension);
  QString path;
  if (dialog.exec() == QDialog::Accepted) path = dialog.selectedFiles().value(0);
  if (!path.isEmpty() && !path.endsWith(QLatin1Char('.') + extension, Qt::CaseInsensitive)) {
    path += QLatin1Char('.') + extension;
  }
  if (path.isEmpty()) {
    QJsonObject out;
    out.insert("cancelled", true);
    return jsonOk(out);
  }
  QJsonObject out;
  out.insert("path", path);
  out.insert("cancelled", false);
  return jsonOk(out);
}

QString ExoffBridge::writeExport(const QString &path, const QString &base64, const QString &format) {
  if (path.isEmpty() || path.contains(QChar(u'\0')) || !QFileInfo(path).isAbsolute()) {
    return jsonError(QStringLiteral("export path must be an absolute file path"));
  }
  const QString suffix = QFileInfo(path).suffix().toLower();
  if (format == QLatin1String("svg")) {
    if (suffix != QLatin1String("svg")) return jsonError(QStringLiteral("export path must end in .svg"));
  } else if (format == QLatin1String("png")) {
    if (suffix != QLatin1String("png")) return jsonError(QStringLiteral("export path must end in .png"));
  } else {
    return jsonError(QStringLiteral("unsupported export format"));
  }
  // Base64 expands by 4/3. Cap the encoded payload before decoding.
  constexpr qsizetype kMaxExportBytes = 32 * 1024 * 1024;
  constexpr qsizetype kMaxExportBase64 = ((kMaxExportBytes + 2) / 3) * 4 + 4;
  if (base64.size() > kMaxExportBase64) return jsonError(QStringLiteral("export exceeds 32 MiB"));
  const auto decoded = QByteArray::fromBase64Encoding(base64.toLatin1(), QByteArray::AbortOnBase64DecodingErrors);
  if (!decoded) return jsonError(QStringLiteral("export data is not valid base64"));
  const QByteArray bytes = decoded.decoded;
  if (bytes.size() > kMaxExportBytes) return jsonError(QStringLiteral("export exceeds 32 MiB"));
  const QFileInfo info(path);
  if (info.isSymLink() || (info.exists() && !info.isFile())) {
    return jsonError(QStringLiteral("export path is not a regular file"));
  }
  QString error;
  if (!exoff::atomicWrite(path, bytes, &error)) return jsonError(error);
  return jsonOk({});
}

QString ExoffBridge::confirmUnsaved(const QString &filename) {
  QMessageBox box;
  box.setWindowTitle("Unsaved drawing");
  box.setText(QString("Save changes to %1?").arg(filename.isEmpty() ? "Untitled" : filename));
  box.setStandardButtons(QMessageBox::Save | QMessageBox::Discard | QMessageBox::Cancel);
  box.setDefaultButton(QMessageBox::Save);
  const auto choice = box.exec();
  QJsonObject out;
  if (choice == QMessageBox::Save) out.insert("choice", "save");
  else if (choice == QMessageBox::Discard) out.insert("choice", "discard");
  else out.insert("choice", "cancel");
  return jsonOk(out);
}

QString ExoffBridge::listRecent() {
  const auto recent = exoff::loadRecent(exoff::defaultConfigDir());
  QJsonArray paths;
  for (const QString &path : recent.paths) paths.append(path);
  QJsonObject out;
  out.insert("paths", paths);
  return jsonOk(out);
}

QString ExoffBridge::touchRecent(const QString &path) {
  exoff::touchRecent(exoff::defaultConfigDir(), path);
  return jsonOk({});
}

QString ExoffBridge::removeRecent(const QString &path) {
  exoff::removeRecent(exoff::defaultConfigDir(), path);
  return jsonOk({});
}

QString ExoffBridge::readLibrary() {
  QJsonObject out;
  out.insert("libraryJson", QString::fromUtf8(exoff::readLibrary(exoff::defaultConfigDir())));
  return jsonOk(out);
}

QString ExoffBridge::writeLibrary(const QString &libraryJson) {
  QString error;
  if (!exoff::writeLibrary(exoff::defaultConfigDir(), libraryJson.toUtf8(), &error)) return jsonError(error);
  return jsonOk({});
}

QString ExoffBridge::setWindowTitle(const QString &title) {
  emit titleChanged(title);
  return jsonOk({});
}

QString ExoffBridge::log(const QString &level, const QString &message) {
  QTextStream err(stderr);
  err << level << ": " << message << '\n';
  return jsonOk({});
}

QString ExoffBridge::closeWindow() {
  emit closeRequested();
  return jsonOk({});
}

QString ExoffBridge::ready() {
  frontendReady_ = true;
  emitReady();
  emit themeChanged(theme_->themeJson());
  return jsonOk({});
}

QString ExoffBridge::diskSha256(const QString &path) {
  QFile file(path);
  if (!file.open(QIODevice::ReadOnly)) return jsonError(file.errorString());
  QJsonObject out;
  out.insert("sha256", exoff::sha256Hex(file.readAll()));
  return jsonOk(out);
}

QString ExoffBridge::setDocumentPath(const QString &path) {
  if (path.isEmpty()) {
    launchNew_ = false;
    applyDocumentPath(QString());
    return jsonOk({});
  }
  const QString canonical = QFileInfo(path).canonicalFilePath();
  applyDocumentPath(canonical.isEmpty() ? QFileInfo(path).absoluteFilePath() : canonical);
  return jsonOk({});
}

QString ExoffBridge::beginUntitled() {
  launchNew_ = true;
  applyDocumentPath(QString());
  return jsonOk({});
}


static QString resolveSkillsDir() {
  const QString rel = QFileInfo(QCoreApplication::applicationDirPath() + "/../../skills/excalidraw-sketching").absoluteFilePath();
  if (QDir(rel).exists()) return rel;
  return QFileInfo(QString(EXOFF_SKILLS_DIR) + "/excalidraw-sketching").absoluteFilePath();
}

static bool copyDirRecursive(const QString &srcDir, const QString &dstDir, QString *error) {
  QDir src(srcDir);
  if (!src.exists()) {
    if (error) *error = "bundled skill folder not found: " + srcDir;
    return false;
  }
  if (QFileInfo(dstDir).isSymLink()) {
    if (error) *error = "refusing to install into a symlink";
    return false;
  }
  if (!QDir().mkpath(dstDir)) {
    if (error) *error = "cannot create directory: " + dstDir;
    return false;
  }
  const QString dstBase = QFileInfo(dstDir).canonicalFilePath().isEmpty()
                              ? QFileInfo(dstDir).absoluteFilePath()
                              : QFileInfo(dstDir).canonicalFilePath();
  QDirIterator it(srcDir, QDir::Files | QDir::Dirs | QDir::NoDotAndDotDot, QDirIterator::Subdirectories);
  while (it.hasNext()) {
    it.next();
    const QString relPath = src.relativeFilePath(it.filePath());
    QString targetPath;
    QString confineError;
    if (!exoff::confinePath(dstBase, relPath, &targetPath, &confineError)) {
      if (error) *error = confineError;
      return false;
    }
    if (it.fileInfo().isDir()) {
      if (!QDir().mkpath(targetPath)) {
        if (error) *error = "cannot create directory: " + targetPath;
        return false;
      }
    } else {
      if (QFileInfo(targetPath).isSymLink()) {
        if (error) *error = "refusing to overwrite symlink: " + targetPath;
        return false;
      }
      QDir().mkpath(QFileInfo(targetPath).absolutePath());
      if (QFile::exists(targetPath) && !QFile::remove(targetPath)) {
        if (error) *error = "cannot overwrite: " + targetPath;
        return false;
      }
      if (!QFile::copy(it.filePath(), targetPath)) {
        if (error) *error = "cannot copy to: " + targetPath;
        return false;
      }
    }
  }
  return true;
}

QString ExoffBridge::appInfo() {
  const QString skillsDir = resolveSkillsDir();
  QJsonObject out;
  out.insert("pluginVersion", "0.1.0");
  out.insert("excalidrawVersion", "0.18.0-6917251");
  out.insert("qtVersion", QString::fromLatin1(qVersion()));
  out.insert("runtime", "Qt6 WebEngine + Omarchy QuickShell plugin");
  out.insert("homeDir", QDir::homePath());
  out.insert("configDir", exoff::defaultConfigDir());
  out.insert("skillsDir", skillsDir);
  out.insert("skillsAvailable", QDir(skillsDir).exists());
  return jsonOk(out);
}

QString ExoffBridge::pickFolder() {
  const QString dir = QFileDialog::getExistingDirectory(nullptr, "Choose Folder", QDir::homePath());
  QJsonObject out;
  out.insert("cancelled", dir.isEmpty());
  out.insert("path", dir);
  return jsonOk(out);
}

QString ExoffBridge::installSkill(const QString &targetsJson) {
  QJsonParseError parseErr;
  const QJsonDocument doc = QJsonDocument::fromJson(targetsJson.toUtf8(), &parseErr);
  if (parseErr.error != QJsonParseError::NoError || !doc.isArray()) {
    return jsonError("invalid targets list");
  }
  const QString srcDir = resolveSkillsDir();
  QJsonArray installed;
  for (const QJsonValue &val : doc.array()) {
    const QString dest = val.toString().trimmed();
    if (dest.isEmpty()) continue;
    if (QFileInfo(dest).isSymLink()) {
      return jsonError("refusing to install into a symlink");
    }
    QString err;
    if (!copyDirRecursive(srcDir, dest, &err)) {
      return jsonError(err);
    }
    installed.append(dest);
  }
  QJsonObject out;
  out.insert("installed", installed);
  return jsonOk(out);
}

QString ExoffBridge::reportDrawEvent(const QString &eventJson) {
  QJsonParseError parseErr;
  const QJsonDocument doc = QJsonDocument::fromJson(eventJson.toUtf8(), &parseErr);
  if (parseErr.error != QJsonParseError::NoError || !doc.isObject()) {
    return jsonError("invalid draw event");
  }
  const QJsonObject ev = doc.object();
  const QString eventName = ev.value(QStringLiteral("event")).toString();
  if (eventName != QStringLiteral("draw-started") &&
      eventName != QStringLiteral("draw-finished") &&
      eventName != QStringLiteral("draw-cancelled") &&
      eventName != QStringLiteral("draw-error") &&
      eventName != QStringLiteral("canvas-status") &&
      eventName != QStringLiteral("snapshot") &&
      eventName != QStringLiteral("snapshot-error")) {
    return jsonError("unknown draw event");
  }
  socket_->sendEvent(ev);
  return jsonOk(QJsonObject());
}

void ExoffBridge::handleControlCommand(const QJsonObject &command) {
  const QString cmd = command.value("cmd").toString();
  if (cmd == "focus") {
    emit focusRequested();
    return;
  }
  if (cmd == "theme") {
    reloadTheme();
    return;
  }
  if (cmd == "state") {
    emitReady();
    return;
  }
  if (cmd == "close") {
    emit closeRequested();
    return;
  }
  if (cmd == "draw-strokes") {
    const exoff::StrokeValidationResult validated = exoff::validateDrawStrokesCommand(command);
    if (!validated.ok) {
      QJsonObject errEvent;
      errEvent.insert(QStringLiteral("event"), QStringLiteral("draw-error"));
      if (command.value(QStringLiteral("requestId")).isString()) {
        errEvent.insert(QStringLiteral("requestId"), command.value(QStringLiteral("requestId")).toString());
      }
      errEvent.insert(QStringLiteral("error"), validated.error);
      socket_->sendEvent(errEvent);
      return;
    }
    emit controlCommand(QString::fromUtf8(QJsonDocument(validated.normalized).toJson(QJsonDocument::Compact)));
    return;
  }
  if (cmd == "canvas-status" || cmd == "snapshot") {
    QJsonObject norm;
    norm.insert(QStringLiteral("cmd"), cmd);
    const QJsonValue reqId = command.value(QStringLiteral("requestId"));
    if (!reqId.isString() || reqId.toString().isEmpty() || reqId.toString().size() > exoff::kMaxRequestIdLength) {
      return;
    }
    norm.insert(QStringLiteral("requestId"), reqId.toString());
    if (cmd == "snapshot") {
      QString format = QStringLiteral("png");
      if (command.contains(QStringLiteral("format")) && !command.value(QStringLiteral("format")).isNull()) {
        if (!command.value(QStringLiteral("format")).isString()) return;
        format = command.value(QStringLiteral("format")).toString();
      }
      if (format != QLatin1String("png") && format != QLatin1String("json")) return;
      norm.insert(QStringLiteral("format"), format);
    }
    emit controlCommand(QString::fromUtf8(QJsonDocument(norm).toJson(QJsonDocument::Compact)));
    return;
  }
  if (cmd == "cancel-draw") {
    QJsonObject norm;
    norm.insert(QStringLiteral("cmd"), QStringLiteral("cancel-draw"));
    if (command.value(QStringLiteral("requestId")).isString()) {
      norm.insert(QStringLiteral("requestId"), command.value(QStringLiteral("requestId")).toString());
    }
    emit controlCommand(QString::fromUtf8(QJsonDocument(norm).toJson(QJsonDocument::Compact)));
    return;
  }
  emit controlCommand(QString::fromUtf8(QJsonDocument(command).toJson(QJsonDocument::Compact)));
}

void ExoffBridge::emitReady() {
  QJsonObject event;
  event.insert("event", "ready");
  event.insert("pid", QCoreApplication::applicationPid());
  event.insert("kind", currentKind());
  if (currentPath_.isEmpty()) event.insert("path", QJsonValue::Null);
  else event.insert("path", currentPath_);
  socket_->sendEvent(event);
}

void ExoffBridge::reloadTheme() {
  theme_->loadFile(theme_->path());
}
