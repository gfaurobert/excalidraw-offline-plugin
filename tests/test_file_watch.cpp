#include <QtTest>
#include <QDir>
#include <QFile>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <cstdio>

#include "file_watch.h"
#include "scene_io.h"

namespace {
bool writeBytes(const QString &path, const QByteArray &data) {
  QFile f(path);
  if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) return false;
  return f.write(data) == data.size() && f.flush();
}
}  // namespace

class TestFileWatch : public QObject {
  Q_OBJECT
private slots:
  void detectsInPlaceRewriteAndSuppressesOwnWrite() {
    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    const QString path = dir.filePath("drawing.excalidraw");
    const QByteArray v1("{\"version\":1}\n");
    QVERIFY(writeBytes(path, v1));

    FileWatch watch;
    watch.watchDocument(path);
    watch.setLastWrittenSha256(exoff::sha256Hex(v1));

    QSignalSpy spy(&watch, &FileWatch::fileChanged);

    // Own write (same hash) must not fire
    QVERIFY(writeBytes(path, v1));
    QTest::qWait(300);
    QCOMPARE(spy.count(), 0);

    // External in-place truncate+write must fire once
    const QByteArray v2("{\"version\":2}\n");
    QVERIFY(writeBytes(path, v2));
    QVERIFY(spy.wait(1500));
    QCOMPARE(spy.count(), 1);
    QCOMPARE(spy.at(0).at(0).toString(), path);
    QCOMPARE(spy.at(0).at(1).toString(), exoff::sha256Hex(v2));

    // No duplicate event
    QTest::qWait(250);
    QCOMPARE(spy.count(), 1);
  }

  void detectsAtomicRenameAndRearmsForNextWrite() {
    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    const QString path = dir.filePath("drawing.excalidraw");
    const QString tmp = dir.filePath(".drawing.tmp");
    const QByteArray v1("{\"version\":1}\n");
    QVERIFY(writeBytes(path, v1));

    FileWatch watch;
    watch.watchDocument(path);
    watch.setLastWrittenSha256(exoff::sha256Hex(v1));

    QSignalSpy spy(&watch, &FileWatch::fileChanged);

    // Atomic temp+rename (new inode)
    const QByteArray v2("{\"version\":2,\"via\":\"rename\"}\n");
    QVERIFY(writeBytes(tmp, v2));
    QVERIFY(std::rename(QFile::encodeName(tmp).constData(), QFile::encodeName(path).constData()) == 0);
    QVERIFY(spy.wait(1500));
    QCOMPARE(spy.count(), 1);
    QCOMPARE(spy.at(0).at(1).toString(), exoff::sha256Hex(v2));

    // Subsequent in-place write on the NEW inode must also fire
    const QByteArray v3("{\"version\":3,\"via\":\"inplace-after-rename\"}\n");
    QVERIFY(writeBytes(path, v3));
    QVERIFY(spy.wait(1500));
    QCOMPARE(spy.count(), 2);
    QCOMPARE(spy.at(1).at(1).toString(), exoff::sha256Hex(v3));
  }

  void detectsDeleteAndRecreate() {
    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    const QString path = dir.filePath("drawing.excalidraw");
    const QByteArray v1("{\"version\":1}\n");
    QVERIFY(writeBytes(path, v1));

    FileWatch watch;
    watch.watchDocument(path);
    watch.setLastWrittenSha256(exoff::sha256Hex(v1));

    QSignalSpy spy(&watch, &FileWatch::fileChanged);

    QVERIFY(QFile::remove(path));
    QTest::qWait(250);
    QCOMPARE(spy.count(), 0);

    const QByteArray v2("{\"version\":2,\"via\":\"recreate\"}\n");
    QVERIFY(writeBytes(path, v2));
    QVERIFY(spy.wait(1500));
    QCOMPARE(spy.count(), 1);
    QCOMPARE(spy.at(0).at(1).toString(), exoff::sha256Hex(v2));
  }
};

QTEST_MAIN(TestFileWatch)
#include "test_file_watch.moc"
