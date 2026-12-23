#include "scene_io.h"

#include <QCoreApplication>
#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <fcntl.h>
#include <unistd.h>

namespace exoff {
namespace {

bool fsyncFd(int fd) {
  return fd >= 0 && ::fsync(fd) == 0;
}

bool fsyncDirectory(const QString &dirPath) {
  const int fd = ::open(QFile::encodeName(dirPath).constData(), O_RDONLY | O_DIRECTORY);
  if (fd < 0) return false;
  const bool ok = fsyncFd(fd);
  ::close(fd);
  return ok;
}

QByteArray readFile(const QString &path, QString *error) {
  QFile file(path);
  if (!file.open(QIODevice::ReadOnly)) {
    if (error) *error = file.errorString();
    return {};
  }
  return file.readAll();
}

QString dataUrlFromBytes(const QString &mimeType, const QByteArray &bytes) {
  return QString("data:%1;base64,%2").arg(mimeType, QString::fromLatin1(bytes.toBase64()));
}

bool decodeDataUrl(const QString &dataUrl, QByteArray *bytes, QString *mimeType) {
  const int comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith("data:") || comma < 0) return false;
  const QString header = dataUrl.mid(5, comma - 5);
  *mimeType = header.section(';', 0, 0);
  const QByteArray payload = dataUrl.mid(comma + 1).toLatin1();
  *bytes = header.contains("base64") ? QByteArray::fromBase64(payload) : QByteArray::fromPercentEncoding(payload);
  return true;
}

}  // namespace

QString sha256Hex(const QByteArray &bytes) {
  return QString::fromLatin1(QCryptographicHash::hash(bytes, QCryptographicHash::Sha256).toHex());
}

bool isOwnWrite(const QByteArray &diskBytes, const QString &lastWrittenSha256) {
  return !lastWrittenSha256.isEmpty() && sha256Hex(diskBytes) == lastWrittenSha256;
}

QString mimeExtension(const QString &mimeType) {
  const QString mime = mimeType.toLower();
  if (mime == "image/png") return "png";
  if (mime == "image/jpeg") return "jpg";
  if (mime == "image/jpg") return "jpg";
  if (mime == "image/gif") return "gif";
  if (mime == "image/webp") return "webp";
  if (mime == "image/svg+xml") return "svg";
  return "bin";
}

bool confinePath(const QString &root, const QString &candidate, QString *resolved, QString *error) {
  const QString cleanRoot = QDir(root).absolutePath();
  if (candidate.contains("..")) {
    if (error) *error = "path contains ..";
    return false;
  }
  const QString joined = QDir::isAbsolutePath(candidate) ? QDir::cleanPath(candidate)
                                                        : QDir(cleanRoot).absoluteFilePath(candidate);
  const QString clean = QDir::cleanPath(joined);
  if (clean != cleanRoot && !clean.startsWith(cleanRoot + "/")) {
    if (error) *error = "path escapes root";
    return false;
  }
  if (resolved) *resolved = clean;
  return true;
}

bool atomicWrite(const QString &destPath, const QByteArray &bytes, QString *error) {
  const QFileInfo destInfo(destPath);
  QDir dir = destInfo.dir();
  if (!dir.exists() && !dir.mkpath(".")) {
    if (error) *error = "cannot create destination directory";
    return false;
  }
  const QString tmpPath = dir.filePath(QString(".%1.%2.tmp")
                                           .arg(destInfo.fileName())
                                           .arg(QCoreApplication::applicationPid()));
  QFile tmp(tmpPath);
  if (!tmp.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
    if (error) *error = tmp.errorString();
    return false;
  }
  if (tmp.write(bytes) != bytes.size() || !tmp.flush() || !fsyncFd(tmp.handle())) {
    if (error) *error = "failed to write temporary file";
    tmp.close();
    tmp.remove();
    return false;
  }
  tmp.close();
  if (::rename(QFile::encodeName(tmpPath).constData(), QFile::encodeName(destPath).constData()) != 0) {
    if (error) *error = "atomic rename failed";
    QFile::remove(tmpPath);
    return false;
  }
  if (!fsyncDirectory(dir.absolutePath())) {
    if (error) *error = "failed to fsync destination directory";
    return false;
  }
  return true;
}

SceneReadResult readScene(const QString &path) {
  SceneReadResult result;
  QString error;
  const QByteArray bytes = readFile(path, &error);
  if (bytes.isEmpty() && !QFileInfo::exists(path)) {
    result.error = error.isEmpty() ? QString("cannot read %1").arg(path) : error;
    return result;
  }
  QJsonParseError parseError;
  const QJsonDocument doc = QJsonDocument::fromJson(bytes, &parseError);
  if (parseError.error != QJsonParseError::NoError || !doc.isObject()) {
    result.error = parseError.errorString();
    return result;
  }
  const QJsonObject root = doc.object();
  QJsonObject filesOut;
  QStringList warnings;
  const QJsonObject files = root.value("files").toObject();
  const QString drawingDir = QFileInfo(path).absolutePath();
  for (auto it = files.begin(); it != files.end(); ++it) {
    QJsonObject entry = it.value().toObject();
    const QString id = entry.value("id").toString(it.key());
    const QString mime = entry.value("mimeType").toString("application/octet-stream");
    if (entry.contains("dataURL") && entry.value("dataURL").toString().startsWith("data:")) {
      filesOut.insert(id, entry);
      continue;
    }
    const QString relative = entry.value("path").toString();
    QString resolved;
    QString confineError;
    if (relative.isEmpty() || !confinePath(drawingDir, relative, &resolved, &confineError) || !QFileInfo::exists(resolved)) {
      warnings.append(QString("missing asset %1").arg(relative.isEmpty() ? id : relative));
      continue;
    }
    QString readError;
    const QByteArray assetBytes = readFile(resolved, &readError);
    if (!readError.isEmpty() && assetBytes.isEmpty()) {
      warnings.append(QString("unreadable asset %1").arg(relative));
      continue;
    }
    entry.insert("dataURL", dataUrlFromBytes(mime, assetBytes));
    filesOut.insert(id, entry);
  }
  QJsonObject payload;
  payload.insert("ok", true);
  const QString canonical = QFileInfo(path).canonicalFilePath();
  payload.insert("path", canonical.isEmpty() ? QFileInfo(path).absoluteFilePath() : canonical);
  payload.insert("elements", root.value("elements").toArray());
  payload.insert("appState", root.value("appState").toObject());
  payload.insert("files", filesOut);
  QJsonArray warningArray;
  for (const QString &warning : warnings) warningArray.append(warning);
  payload.insert("warnings", warningArray);
  result.ok = true;
  result.payloadJson = QJsonDocument(payload).toJson(QJsonDocument::Compact);
  result.warnings = warnings;
  result.sha256 = sha256Hex(bytes);
  return result;
}

SceneWriteResult writeScene(const QString &path, const QByteArray &sceneJson) {
  SceneWriteResult result;
  QJsonParseError parseError;
  const QJsonDocument sceneDoc = QJsonDocument::fromJson(sceneJson, &parseError);
  if (parseError.error != QJsonParseError::NoError || !sceneDoc.isObject()) {
    result.error = parseError.errorString();
    return result;
  }
  const QJsonObject scene = sceneDoc.object();
  QJsonObject appState = scene.value("appState").toObject();
  appState.remove("collaborators");
  QJsonObject filesOut;
  const QJsonObject files = scene.value("files").toObject();
  const QString drawingDir = QFileInfo(path).absolutePath();
  const QString assetsDir = drawingDir + "/assets";
  for (auto it = files.begin(); it != files.end(); ++it) {
    QJsonObject entry = it.value().toObject();
    const QString id = entry.value("id").toString(it.key());
    const QString mime = entry.value("mimeType").toString("application/octet-stream");
    QByteArray assetBytes;
    QString decodedMime = mime;
    if (entry.contains("dataURL")) {
      if (!decodeDataUrl(entry.value("dataURL").toString(), &assetBytes, &decodedMime)) {
        result.error = QString("invalid dataURL for %1").arg(id);
        return result;
      }
    } else if (entry.contains("path")) {
      QString resolved;
      QString confineError;
      if (!confinePath(drawingDir, entry.value("path").toString(), &resolved, &confineError)) {
        result.error = confineError;
        return result;
      }
      QString readError;
      assetBytes = readFile(resolved, &readError);
    }
    const QString ext = mimeExtension(decodedMime.isEmpty() ? mime : decodedMime);
    const QString relative = QString("assets/%1.%2").arg(id, ext);
    QString writeError;
    if (!QDir().mkpath(assetsDir) || !atomicWrite(drawingDir + "/" + relative, assetBytes, &writeError)) {
      result.error = writeError.isEmpty() ? QString("failed to write asset %1").arg(id) : writeError;
      return result;
    }
    QJsonObject stored;
    stored.insert("id", id);
    stored.insert("mimeType", mime);
    stored.insert("path", relative);
    stored.insert("created", entry.value("created").toDouble(0));
    filesOut.insert(id, stored);
  }
  QJsonObject out;
  out.insert("type", "excalidraw");
  out.insert("version", 2);
  out.insert("source", "gfaurobert.excalidraw-offline");
  out.insert("elements", scene.value("elements").toArray());
  out.insert("appState", appState);
  out.insert("files", filesOut);
  QByteArray bytes = QJsonDocument(out).toJson(QJsonDocument::Indented);
  if (!bytes.endsWith('\n')) bytes.append('\n');
  QString writeError;
  if (!atomicWrite(path, bytes, &writeError)) {
    result.error = writeError;
    return result;
  }
  result.ok = true;
  result.sha256 = sha256Hex(bytes);
  return result;
}

SceneWriteResult autosaveScene(const QString &path, const QByteArray &sceneJson, const QString &lastWrittenSha256) {
  SceneWriteResult result;
  QString error;
  const QByteArray disk = readFile(path, &error);
  if (!disk.isEmpty() || QFileInfo::exists(path)) {
    const QString diskHash = sha256Hex(disk);
    if (!lastWrittenSha256.isEmpty() && diskHash != lastWrittenSha256) {
      result.conflict = true;
      result.error = "disk changed during autosave";
      result.sha256 = diskHash;
      return result;
    }
  }
  return writeScene(path, sceneJson);
}

}  // namespace exoff
