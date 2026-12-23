#include <QtTest>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTemporaryDir>
#include "scene_io.h"

static QByteArray readAll(const QString &path) {
  QFile file(path);
  if (!file.open(QIODevice::ReadOnly)) return {};
  return file.readAll();
}

class TestSceneIo : public QObject {
  Q_OBJECT
private slots:
  void atomicWriteReplacesDestination() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/diagram.excalidraw";
    QString error;
    QVERIFY(exoff::atomicWrite(dest, QByteArray("one\n"), &error));
    QVERIFY(exoff::atomicWrite(dest, QByteArray("two\n"), &error));
    QCOMPARE(readAll(dest), QByteArray("two\n"));
    const QString tmp = dir.path() + "/.diagram.excalidraw." + QString::number(QCoreApplication::applicationPid()) + ".tmp";
    QVERIFY(!QFileInfo::exists(tmp));
  }

  void failedWriteLeavesPreviousBytes() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/diagram.excalidraw";
    QString error;
    QVERIFY(exoff::atomicWrite(dest, QByteArray("keep\n"), &error));
    QVERIFY(QFile::setPermissions(dir.path(), QFileDevice::ReadOwner | QFileDevice::ExeOwner));
    const bool wrote = exoff::atomicWrite(dest, QByteArray("lost\n"), &error);
    QVERIFY(QFile::setPermissions(dir.path(), QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner));
    QVERIFY(!wrote);
    QCOMPARE(readAll(dest), QByteArray("keep\n"));
  }

  void readMinimalScene() {
    const auto result = exoff::readScene(QString(TEST_FIXTURE_DIR) + "/scene-minimal.excalidraw");
    QVERIFY(result.ok);
    const auto doc = QJsonDocument::fromJson(result.payloadJson);
    QCOMPARE(doc.object().value("path").toString(), QFileInfo(QString(TEST_FIXTURE_DIR) + "/scene-minimal.excalidraw").canonicalFilePath());
    QCOMPARE(doc.object().value("elements").toArray().size(), 1);
  }

  void missingAssetWarnsAndStillLoads() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/drawing.excalidraw";
    QVERIFY(QFile::copy(QString(TEST_FIXTURE_DIR) + "/scene-missing-asset.excalidraw", dest));
    const auto result = exoff::readScene(dest);
    QVERIFY(result.ok);
    QVERIFY(!result.warnings.isEmpty());
    const auto files = QJsonDocument::fromJson(result.payloadJson).object().value("files").toObject();
    QVERIFY(!files.contains("filebbb"));
  }

  void embeddedDataUrlIsAccepted() {
    const auto result = exoff::readScene(QString(TEST_FIXTURE_DIR) + "/scene-embedded-image.excalidraw");
    QVERIFY(result.ok);
    const auto files = QJsonDocument::fromJson(result.payloadJson).object().value("files").toObject();
    QVERIFY(files.value("fileaaa").toObject().value("dataURL").toString().startsWith("data:image/png"));
  }

  void escapingAssetPathIsTreatedAsMissing() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/drawing.excalidraw";
    QVERIFY(QFile::copy(QString(TEST_FIXTURE_DIR) + "/scene-escape-asset.excalidraw", dest));
    const auto result = exoff::readScene(dest);
    QVERIFY(result.ok);
    QVERIFY(!result.warnings.isEmpty());
  }

  void corruptJsonReturnsErrorAndNoPartialScene() {
    const auto result = exoff::readScene(QString(TEST_FIXTURE_DIR) + "/scene-corrupt.excalidraw");
    QVERIFY(!result.ok);
    QVERIFY(result.payloadJson.isEmpty());
    QVERIFY(!result.error.isEmpty());
  }

  void writeSceneStripsCollaboratorsAndWritesAssets() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/drawing.excalidraw";
    const QByteArray scene = R"({
      "elements": [],
      "appState": { "viewBackgroundColor": "#ffffff", "collaborators": { "a": 1 } },
      "files": {
        "fileaaa": {
          "id": "fileaaa",
          "mimeType": "image/png",
          "dataURL": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          "created": 1
        }
      }
    })";
    const auto written = exoff::writeScene(dest, scene);
    QVERIFY(written.ok);
    const QByteArray disk = readAll(dest);
    QVERIFY(disk.endsWith('\n'));
    const auto obj = QJsonDocument::fromJson(disk).object();
    QCOMPARE(obj.value("type").toString(), QString("excalidraw"));
    QCOMPARE(obj.value("version").toInt(), 2);
    QCOMPARE(obj.value("source").toString(), QString("gfaurobert.excalidraw-offline"));
    QVERIFY(!obj.value("appState").toObject().contains("collaborators"));
    QVERIFY(!obj.value("files").toObject().value("fileaaa").toObject().contains("dataURL"));
    QCOMPARE(obj.value("files").toObject().value("fileaaa").toObject().value("path").toString(),
             QString("assets/fileaaa.png"));
    QVERIFY(QFileInfo::exists(dir.path() + "/assets/fileaaa.png"));
    QCOMPARE(written.sha256, exoff::sha256Hex(disk));
  }

  void writeSceneRejectsUnsafeAssetId() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/drawing.excalidraw";
    const QByteArray scene = R"({
      "elements": [],
      "appState": {},
      "files": {
        "../evil": {
          "id": "../evil",
          "mimeType": "image/png",
          "dataURL": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          "created": 1
        }
      }
    })";
    const auto written = exoff::writeScene(dest, scene);
    QVERIFY(!written.ok);
    QVERIFY(written.error.contains("unsafe"));
  }

  void readSceneEnforcesSizeLimit() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/huge.excalidraw";
    QFile file(dest);
    QVERIFY(file.open(QIODevice::WriteOnly));
    file.write(QByteArray(65 * 1024 * 1024 + 1, 'a'));
    file.close();
    const auto result = exoff::readScene(dest);
    QVERIFY(!result.ok);
    QVERIFY(!result.error.isEmpty());
  }

  void readSceneCapsTotalLinkedAssetBytes() {
    QTemporaryDir dir;
    QVERIFY(QDir(dir.path()).mkpath("assets"));
    const QByteArray payload(600, 'x');
    for (int i = 1; i <= 3; ++i) {
      QFile asset(dir.path() + QString("/assets/a%1.bin").arg(i));
      QVERIFY(asset.open(QIODevice::WriteOnly));
      QCOMPARE(asset.write(payload), payload.size());
    }
    const QString dest = dir.path() + "/drawing.excalidraw";
    const QByteArray scene = R"({
      "type": "excalidraw",
      "version": 2,
      "elements": [],
      "appState": {},
      "files": {
        "a1": { "id": "a1", "mimeType": "application/octet-stream", "path": "assets/a1.bin" },
        "a2": { "id": "a2", "mimeType": "application/octet-stream", "path": "assets/a2.bin" },
        "a3": { "id": "a3", "mimeType": "application/octet-stream", "path": "assets/a3.bin" }
      }
    })";
    QString err;
    QVERIFY(exoff::atomicWrite(dest, scene, &err));

    // Per-asset cap allows each 600-byte asset, but total cap (1200) stops before the 3rd.
    const auto result = exoff::readSceneWithLimits(dest, 1024 * 1024, 1000, 1200);
    QVERIFY(result.ok);
    const auto files = QJsonDocument::fromJson(result.payloadJson).object().value("files").toObject();
    QCOMPARE(files.size(), 2);
    QVERIFY(!result.warnings.isEmpty());
    bool sawTotalLimitWarning = false;
    for (const QString &w : result.warnings) {
      if (w.contains("total asset size limit")) sawTotalLimitWarning = true;
    }
    QVERIFY(sawTotalLimitWarning);
  }

  void readSceneRejectsDirectoryAsDrawing() {
    QTemporaryDir dir;
    const auto result = exoff::readScene(dir.path());
    QVERIFY(!result.ok);
    QVERIFY(result.error.contains("regular file"));
  }

  void autosaveRefusesWhenDiskHashChanged() {
    QTemporaryDir dir;
    const QString dest = dir.path() + "/drawing.excalidraw";
    QString error;
    QVERIFY(exoff::atomicWrite(dest, QByteArray("{\"type\":\"excalidraw\",\"version\":2,\"elements\":[],\"appState\":{},\"files\":{}}\n"), &error));
    const QString last = exoff::sha256Hex(readAll(dest));
    QVERIFY(exoff::atomicWrite(dest, QByteArray("{\"type\":\"excalidraw\",\"version\":2,\"elements\":[1],\"appState\":{},\"files\":{}}\n"), &error));
    const auto result = exoff::autosaveScene(dest, QByteArray("{\"elements\":[],\"appState\":{},\"files\":{}}"), last);
    QVERIFY(!result.ok);
    QVERIFY(result.conflict);
    QCOMPARE(QJsonDocument::fromJson(readAll(dest)).object().value("elements").toArray().size(), 1);
  }
};

QTEST_MAIN(TestSceneIo)
#include "test_scene_io.moc"
