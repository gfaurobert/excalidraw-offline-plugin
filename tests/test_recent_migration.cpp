#include <QtTest>
#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTemporaryDir>
#include "recent_store.h"

static void writeFile(const QString &path, const QByteArray &bytes) {
  QDir().mkpath(QFileInfo(path).absolutePath());
  QFile file(path);
  QVERIFY(file.open(QIODevice::WriteOnly | QIODevice::Truncate));
  QCOMPARE(file.write(bytes), bytes.size());
}

class TestRecentMigration : public QObject {
  Q_OBJECT
private slots:
  void importsRecentAndLibraryWhenDestinationAbsent() {
    QTemporaryDir oldDir;
    QTemporaryDir newDir;
    const QString existing = newDir.path() + "/kept.excalidraw";
    writeFile(existing, "{}\n");
    writeFile(oldDir.path() + "/recent.json",
              QByteArray("{\"version\":1,\"paths\":[\"") + existing.toUtf8() + "\",\"/missing.excalidraw\"]}");
    writeFile(oldDir.path() + "/library.excalidrawlib", "{\"type\":\"excalidrawlib\",\"version\":2,\"libraryItems\":[]}\n");

    exoff::migrateIfNeeded(newDir.path(), oldDir.path());

    const auto recent = exoff::loadRecent(newDir.path());
    QCOMPARE(recent.paths.size(), 1);
    QCOMPARE(recent.paths.at(0), existing);
    QVERIFY(QFile::exists(newDir.path() + "/library.excalidrawlib"));
    QVERIFY(QFile::exists(newDir.path() + "/migrated"));
    QVERIFY(QFile::exists(oldDir.path() + "/recent.json"));
    QVERIFY(QFile::exists(oldDir.path() + "/library.excalidrawlib"));
  }

  void doesNotOverwriteExistingDestinationFiles() {
    QTemporaryDir oldDir;
    QTemporaryDir newDir;
    writeFile(oldDir.path() + "/recent.json", "{\"version\":1,\"paths\":[\"/old.excalidraw\"]}");
    writeFile(newDir.path() + "/recent.json", "{\"version\":1,\"paths\":[\"/new.excalidraw\"]}");
    writeFile(oldDir.path() + "/library.excalidrawlib", "old-lib");
    writeFile(newDir.path() + "/library.excalidrawlib", "new-lib");

    exoff::migrateIfNeeded(newDir.path(), oldDir.path());

    QCOMPARE(exoff::loadRecent(newDir.path()).paths, QStringList{"/new.excalidraw"});
    QFile lib(newDir.path() + "/library.excalidrawlib");
    QVERIFY(lib.open(QIODevice::ReadOnly));
    QCOMPARE(lib.readAll(), QByteArray("new-lib"));
  }

  void capsRecentAtTenAndMovesTouchedPathToFront() {
    QTemporaryDir dir;
    for (int i = 0; i < 12; i++) {
      const QString path = dir.path() + QString("/f%1.excalidraw").arg(i);
      writeFile(path, "{}\n");
      exoff::touchRecent(dir.path(), path);
    }
    auto recent = exoff::loadRecent(dir.path());
    QCOMPARE(recent.paths.size(), 10);
    QCOMPARE(recent.paths.first(), dir.path() + "/f11.excalidraw");
    exoff::touchRecent(dir.path(), dir.path() + "/f5.excalidraw");
    recent = exoff::loadRecent(dir.path());
    QCOMPARE(recent.paths.first(), dir.path() + "/f5.excalidraw");
    QCOMPARE(recent.paths.size(), 10);
  }

  void missingOrCorruptRecentIsEmpty() {
    QTemporaryDir dir;
    QCOMPARE(exoff::loadRecent(dir.path()).paths.size(), 0);
    writeFile(dir.path() + "/recent.json", "nope");
    QCOMPARE(exoff::loadRecent(dir.path()).paths.size(), 0);
  }

  void writesMigrationMarkerWhenSourcesAreAbsent() {
    QTemporaryDir oldDir;
    QTemporaryDir newDir;
    exoff::migrateIfNeeded(newDir.path(), oldDir.path());
    QVERIFY(QFile::exists(newDir.path() + "/migrated"));
    exoff::migrateIfNeeded(newDir.path(), oldDir.path());
    QVERIFY(QFile::exists(newDir.path() + "/migrated"));
  }

  void libraryRoundTrip() {
    QTemporaryDir dir;
    QString error;
    QVERIFY(exoff::writeLibrary(dir.path(), QByteArray("{\"libraryItems\":[1]}"), &error));
    QCOMPARE(exoff::readLibrary(dir.path()), QByteArray("{\"libraryItems\":[1]}"));
  }
};

QTEST_MAIN(TestRecentMigration)
#include "test_recent_migration.moc"
