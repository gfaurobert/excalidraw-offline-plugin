#include <QtTest>
#include "scene_io.h"

class TestOwnWrite : public QObject {
  Q_OBJECT
private slots:
  void hashesKnownBytes() {
    QCOMPARE(exoff::sha256Hex(QByteArray("abc")),
             QString("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
  }

  void ignoresMatchingDiskBytes() {
    const QByteArray bytes("{\"type\":\"excalidraw\"}\n");
    const QString hash = exoff::sha256Hex(bytes);
    QVERIFY(exoff::isOwnWrite(bytes, hash));
  }

  void reportsDifferentBytesAsExternal() {
    const QString hash = exoff::sha256Hex(QByteArray("one"));
    QVERIFY(!exoff::isOwnWrite(QByteArray("two"), hash));
  }
};

QTEST_MAIN(TestOwnWrite)
#include "test_own_write.moc"
