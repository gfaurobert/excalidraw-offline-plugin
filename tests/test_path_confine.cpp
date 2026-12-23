#include <QtTest>
#include <QDir>
#include <QFile>
#include <QTemporaryDir>
#include "scene_io.h"

class TestPathConfine : public QObject {
  Q_OBJECT
private slots:
  void acceptsChildPath() {
    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    QString resolved;
    QString error;
    QVERIFY(exoff::confinePath(dir.path(), QString("assets/file.png"), &resolved, &error));
    QVERIFY(resolved.startsWith(dir.path()));
  }

  void rejectsParentEscape() {
    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    QString resolved;
    QString error;
    QVERIFY(!exoff::confinePath(dir.path(), dir.path() + "/../secret.png", &resolved, &error));
    QVERIFY(error.contains("escape") || error.contains(".."));
  }

  void rejectsDotDotSegment() {
    QTemporaryDir dir;
    QString resolved;
    QString error;
    QVERIFY(!exoff::confinePath(dir.path(), QString("assets/../../etc/passwd"), &resolved, &error));
  }

  void rejectsSymlinkPointingOutsideRoot() {
    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    QTemporaryDir outside;
    QVERIFY(outside.isValid());
    const QString secret = outside.path() + "/secret.bin";
    QVERIFY(QFile(secret).open(QIODevice::WriteOnly));
    const QString link = dir.path() + "/escape";
    QVERIFY(QFile::link(secret, link));
    QString resolved;
    QString error;
    QVERIFY(!exoff::confinePath(dir.path(), QString("escape"), &resolved, &error));
  }

  void rejectsUnsafeAssetIds() {
    QVERIFY(!exoff::isSafeAssetId("../evil"));
    QVERIFY(!exoff::isSafeAssetId("ok/id"));
    QVERIFY(exoff::isSafeAssetId("fileaaa"));
  }
};

QTEST_MAIN(TestPathConfine)
#include "test_path_confine.moc"
