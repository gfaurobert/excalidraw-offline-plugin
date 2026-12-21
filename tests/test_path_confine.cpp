#include <QtTest>
#include <QDir>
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
    QVERIFY(exoff::confinePath(dir.path(), dir.path() + "/assets/file.png", &resolved, &error));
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
};

QTEST_MAIN(TestPathConfine)
#include "test_path_confine.moc"
