#include "recent_store.h"
#include "scene_io.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QStandardPaths>

namespace exoff {
namespace {

QString recentPath(const QString &configDir) { return configDir + "/recent.json"; }
QString libraryPath(const QString &configDir) { return configDir + "/library.excalidrawlib"; }
QString markerPath(const QString &configDir) { return configDir + "/migrated"; }

bool writeJsonFile(const QString &path, const QJsonObject &object, QString *error) {
  QByteArray bytes = QJsonDocument(object).toJson(QJsonDocument::Indented);
  if (!bytes.endsWith('\n')) bytes.append('\n');
  return atomicWrite(path, bytes, error);
}

}  // namespace

QString defaultConfigDir() {
  const QString dir = QDir::homePath() + "/.config/gfaurobert.excalidraw-offline";
  // Earlier builds used the plugin's previous id as the config directory.
  const QString previous = QDir::homePath() + "/.config/gregoire.excalidraw";
  if (!QFileInfo::exists(dir) && QFileInfo(previous).isDir()) QDir().rename(previous, dir);
  return dir;
}

QString legacyConfigDir() {
  return QDir::homePath() + "/.config/excalidraw-offline";
}

RecentList loadRecent(const QString &configDir) {
  RecentList list;
  QFile file(recentPath(configDir));
  if (!file.open(QIODevice::ReadOnly)) return list;
  const QJsonDocument doc = QJsonDocument::fromJson(file.readAll());
  if (!doc.isObject()) return list;
  const QJsonArray paths = doc.object().value("paths").toArray();
  for (const QJsonValue &value : paths) {
    const QString path = value.toString();
    if (!path.isEmpty()) list.paths.append(path);
    if (list.paths.size() == 10) break;
  }
  return list;
}

void touchRecent(const QString &configDir, const QString &path) {
  QDir().mkpath(configDir);
  RecentList list = loadRecent(configDir);
  list.paths.removeAll(path);
  list.paths.prepend(path);
  while (list.paths.size() > 10) list.paths.removeLast();
  QJsonArray array;
  for (const QString &entry : list.paths) array.append(entry);
  QJsonObject object;
  object.insert("version", 1);
  object.insert("paths", array);
  QString error;
  writeJsonFile(recentPath(configDir), object, &error);
}

void removeRecent(const QString &configDir, const QString &path) {
  RecentList list = loadRecent(configDir);
  list.paths.removeAll(path);
  QJsonArray array;
  for (const QString &entry : list.paths) array.append(entry);
  QJsonObject object;
  object.insert("version", 1);
  object.insert("paths", array);
  QString error;
  writeJsonFile(recentPath(configDir), object, &error);
}

QByteArray readLibrary(const QString &configDir) {
  QFile file(libraryPath(configDir));
  if (!file.open(QIODevice::ReadOnly)) return QByteArray("{\"type\":\"excalidrawlib\",\"version\":2,\"libraryItems\":[]}\n");
  return file.readAll();
}

bool writeLibrary(const QString &configDir, const QByteArray &libraryJson, QString *error) {
  QDir().mkpath(configDir);
  return atomicWrite(libraryPath(configDir), libraryJson, error);
}

void migrateIfNeeded(const QString &newConfigDir, const QString &oldConfigDir) {
  QDir().mkpath(newConfigDir);
  if (QFileInfo::exists(markerPath(newConfigDir))) return;

  if (!QFileInfo::exists(recentPath(newConfigDir)) && QFileInfo::exists(recentPath(oldConfigDir))) {
    RecentList imported;
    QFile file(recentPath(oldConfigDir));
    if (file.open(QIODevice::ReadOnly)) {
      const QJsonDocument doc = QJsonDocument::fromJson(file.readAll());
      const QJsonArray paths = doc.object().value("paths").toArray();
      for (const QJsonValue &value : paths) {
        const QString path = value.toString();
        if (path.isEmpty() || !QFileInfo::exists(path)) continue;
        imported.paths.append(path);
        if (imported.paths.size() == 10) break;
      }
    }
    QJsonArray array;
    for (const QString &path : imported.paths) array.append(path);
    QJsonObject object;
    object.insert("version", 1);
    object.insert("paths", array);
    QString error;
    writeJsonFile(recentPath(newConfigDir), object, &error);
  }

  if (!QFileInfo::exists(libraryPath(newConfigDir)) && QFileInfo::exists(libraryPath(oldConfigDir))) {
    QFile::copy(libraryPath(oldConfigDir), libraryPath(newConfigDir));
  }

  QString error;
  atomicWrite(markerPath(newConfigDir), QByteArray("1\n"), &error);
}

}  // namespace exoff
