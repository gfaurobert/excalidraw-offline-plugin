#include "scene_io.h"

#include "exoff_limits.h"

#include <QCoreApplication>
#include <QCryptographicHash>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

namespace exoff {

QByteArray readFileBounded(const QString &path, qint64 maxBytes, QString *error) {
  QFileInfo info(path);
  if (!info.exists() || !info.isFile()) {
    if (error) *error = QStringLiteral("not a regular file");
    return {};
  }
  QFile file(path);
  if (!file.open(QIODevice::ReadOnly)) {
    if (error) *error = file.errorString();
    return {};
  }
  struct stat st {};
  if (::fstat(file.handle(), &st) != 0 || !S_ISREG(st.st_mode)) {
    if (error) *error = QStringLiteral("not a regular file");
    return {};
  }
  const qint64 fileSize = static_cast<qint64>(st.st_size);
  if (maxBytes >= 0 && fileSize > maxBytes) {
    if (error) *error = QString("file exceeds %1 byte limit").arg(maxBytes);
    return {};
  }
  QByteArray out;
  out.reserve(static_cast<int>(qMin(fileSize, maxBytes >= 0 ? maxBytes : fileSize)));
  while (!file.atEnd()) {
    const QByteArray chunk = file.read(1 << 20);
    if (chunk.isEmpty() && file.error() != QFile::NoError) {
      if (error) *error = file.errorString();
      return {};
    }
    out += chunk;
    if (maxBytes >= 0 && out.size() > maxBytes) {
      if (error) *error = QString("file exceeds %1 byte limit").arg(maxBytes);
      return {};
    }
  }
  return out;
}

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

QByteArray readFile(const QString &path, qint64 maxBytes, QString *error) {
  return readFileBounded(path, maxBytes, error);
}

QString rootCanonicalDir(const QString &root) {
  const QString canonical = QFileInfo(root).canonicalFilePath();
  return canonical.isEmpty() ? QDir(root).absolutePath() : canonical;
}

bool isUnderRoot(const QString &rootCanonical, const QString &candidateCanonical) {
  if (candidateCanonical == rootCanonical) return true;
  return candidateCanonical.startsWith(rootCanonical + QLatin1Char('/'));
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

bool isSafeAssetId(const QString &id) {
  if (id.isEmpty() || id.size() > kMaxAssetIdLength) return false;
  static const QRegularExpression re(QStringLiteral("^[A-Za-z0-9._-]+$"));
  return re.match(id).hasMatch();
}

bool confinePath(const QString &root, const QString &candidate, QString *resolved, QString *error) {
  if (candidate.isEmpty()) {
    if (error) *error = QStringLiteral("empty path");
    return false;
  }
  if (QDir::isAbsolutePath(candidate) || candidate.contains(QLatin1String(".."))) {
    if (error) *error = candidate.contains(QLatin1String("..")) ? QStringLiteral("path contains ..")
                                                               : QStringLiteral("absolute path not allowed");
    return false;
  }

  const QString rootCanonical = rootCanonicalDir(root);
  QStringList parts = candidate.split(QLatin1Char('/'), Qt::SkipEmptyParts);
  QString cursor = rootCanonical;
  for (const QString &part : parts) {
    if (part == QLatin1String(".") || part.contains(QLatin1String(".."))) {
      if (error) *error = QStringLiteral("invalid path segment");
      return false;
    }
    cursor = cursor + QLatin1Char('/') + part;
    QFileInfo info(cursor);
    if (!info.exists()) continue;
    if (info.isSymLink()) {
      QString linkCanon = QFileInfo(info.symLinkTarget()).canonicalFilePath();
      if (linkCanon.isEmpty()) {
        const QString combined = QFileInfo(info.absolutePath()).absoluteFilePath() + QLatin1Char('/') + info.symLinkTarget();
        linkCanon = QFileInfo(combined).canonicalFilePath();
      }
      if (linkCanon.isEmpty() || !isUnderRoot(rootCanonical, linkCanon)) {
        if (error) *error = QStringLiteral("symlink escapes root");
        return false;
      }
      cursor = linkCanon;
      continue;
    }
    const QString canon = info.canonicalFilePath();
    if (canon.isEmpty() || !isUnderRoot(rootCanonical, canon)) {
      if (error) *error = QStringLiteral("path escapes root");
      return false;
    }
    cursor = canon;
  }

  const QString clean = QDir::cleanPath(cursor);
  QFileInfo finalInfo(clean);
  const QString finalCanon = finalInfo.canonicalFilePath();
  if (!finalCanon.isEmpty()) {
    if (!isUnderRoot(rootCanonical, finalCanon)) {
      if (error) *error = QStringLiteral("path escapes root");
      return false;
    }
    if (resolved) *resolved = finalCanon;
    return true;
  }
  if (!isUnderRoot(rootCanonical, clean)) {
    if (error) *error = QStringLiteral("path escapes root");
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
  return readSceneWithLimits(path, kMaxDrawingBytes, kMaxAssetBytes, kMaxTotalAssetBytes);
}

SceneReadResult readSceneWithLimits(const QString &path,
                                    qint64 maxDrawingBytes,
                                    qint64 maxAssetBytes,
                                    qint64 maxTotalAssetBytes) {
  SceneReadResult result;
  QString error;
  const QByteArray bytes = readFile(path, maxDrawingBytes, &error);
  if (bytes.isEmpty()) {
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
  qint64 totalAssetBytes = 0;
  for (auto it = files.begin(); it != files.end(); ++it) {
    QJsonObject entry = it.value().toObject();
    const QString id = entry.value("id").toString(it.key());
    const QString mime = entry.value("mimeType").toString("application/octet-stream");
    if (entry.contains("dataURL") && entry.value("dataURL").toString().startsWith("data:")) {
      const qint64 inlineBytes = entry.value("dataURL").toString().toUtf8().size();
      if (maxTotalAssetBytes >= 0 && totalAssetBytes + inlineBytes > maxTotalAssetBytes) {
        warnings.append(QString("asset %1 exceeds total asset size limit").arg(id));
        continue;
      }
      totalAssetBytes += inlineBytes;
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
    const qint64 remaining = (maxTotalAssetBytes >= 0) ? (maxTotalAssetBytes - totalAssetBytes) : maxAssetBytes;
    if (maxTotalAssetBytes >= 0 && remaining <= 0) {
      warnings.append(QString("asset %1 exceeds total asset size limit").arg(relative));
      continue;
    }
    const qint64 effectiveLimit = (maxTotalAssetBytes >= 0)
        ? (maxAssetBytes >= 0 ? qMin(maxAssetBytes, remaining) : remaining)
        : maxAssetBytes;
    QString readError;
    const QByteArray assetBytes = readFile(resolved, effectiveLimit, &readError);
    if (!readError.isEmpty() && assetBytes.isEmpty()) {
      if (maxTotalAssetBytes >= 0 && (maxAssetBytes < 0 || remaining < maxAssetBytes) &&
          readError.contains(QLatin1String("byte limit"))) {
        warnings.append(QString("asset %1 exceeds total asset size limit").arg(relative));
      } else {
        warnings.append(QString("unreadable asset %1").arg(relative));
      }
      continue;
    }
    totalAssetBytes += assetBytes.size();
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
  qint64 totalWrittenAssetBytes = 0;
  for (auto it = files.begin(); it != files.end(); ++it) {
    QJsonObject entry = it.value().toObject();
    const QString id = entry.value("id").toString(it.key());
    if (!isSafeAssetId(id)) {
      result.error = QString("unsafe asset id %1").arg(id);
      return result;
    }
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
      assetBytes = readFile(resolved, kMaxAssetBytes, &readError);
      if (!readError.isEmpty() && assetBytes.isEmpty()) {
        result.error = readError;
        return result;
      }
    }
    if (assetBytes.size() > kMaxAssetBytes) {
      result.error = QString("asset %1 exceeds size limit").arg(id);
      return result;
    }
    if (totalWrittenAssetBytes + assetBytes.size() > kMaxTotalAssetBytes) {
      result.error = QString("total asset bytes exceed size limit");
      return result;
    }
    totalWrittenAssetBytes += assetBytes.size();
    const QString ext = mimeExtension(decodedMime.isEmpty() ? mime : decodedMime);
    const QString relative = QString("assets/%1.%2").arg(id, ext);
    QString assetResolved;
    QString confineError;
    if (!confinePath(drawingDir, relative, &assetResolved, &confineError)) {
      result.error = confineError;
      return result;
    }
    QString writeError;
    if (!QDir().mkpath(assetsDir) || !atomicWrite(assetResolved, assetBytes, &writeError)) {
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
  const QByteArray disk = readFile(path, kMaxDrawingBytes, &error);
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
