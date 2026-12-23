#pragma once

#include <QByteArray>
#include <QString>
#include <QStringList>

namespace exoff {

struct SceneReadResult {
  bool ok = false;
  QString error;
  QByteArray payloadJson;
  QStringList warnings;
  QString sha256;
};

struct SceneWriteResult {
  bool ok = false;
  bool conflict = false;
  QString error;
  QString sha256;
};

QString sha256Hex(const QByteArray &bytes);
bool isOwnWrite(const QByteArray &diskBytes, const QString &lastWrittenSha256);
bool atomicWrite(const QString &destPath, const QByteArray &bytes, QString *error);
bool isSafeAssetId(const QString &id);
bool confinePath(const QString &root, const QString &candidate, QString *resolved, QString *error);
QByteArray readFileBounded(const QString &path, qint64 maxBytes, QString *error);
SceneReadResult readScene(const QString &path);
SceneReadResult readSceneWithLimits(const QString &path,
                                    qint64 maxDrawingBytes,
                                    qint64 maxAssetBytes,
                                    qint64 maxTotalAssetBytes);
SceneWriteResult writeScene(const QString &path, const QByteArray &sceneJson);
SceneWriteResult autosaveScene(const QString &path, const QByteArray &sceneJson, const QString &lastWrittenSha256);
QString mimeExtension(const QString &mimeType);

}
