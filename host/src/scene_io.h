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
bool confinePath(const QString &root, const QString &candidate, QString *resolved, QString *error);
SceneReadResult readScene(const QString &path);
SceneWriteResult writeScene(const QString &path, const QByteArray &sceneJson);
SceneWriteResult autosaveScene(const QString &path, const QByteArray &sceneJson, const QString &lastWrittenSha256);
QString mimeExtension(const QString &mimeType);

}
