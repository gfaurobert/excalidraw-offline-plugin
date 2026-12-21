#pragma once

#include <QByteArray>
#include <QString>
#include <QStringList>

namespace exoff {

struct RecentList {
  QStringList paths;
};

void migrateIfNeeded(const QString &newConfigDir, const QString &oldConfigDir);
RecentList loadRecent(const QString &configDir);
void touchRecent(const QString &configDir, const QString &path);
void removeRecent(const QString &configDir, const QString &path);
QByteArray readLibrary(const QString &configDir);
bool writeLibrary(const QString &configDir, const QByteArray &libraryJson, QString *error);
QString defaultConfigDir();
QString legacyConfigDir();

}
