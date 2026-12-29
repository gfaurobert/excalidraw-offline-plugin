#include <QtTest>
#include <QApplication>
#include <QFile>
#include <QFileDialog>
#include <QJsonDocument>
#include <QJsonObject>
#include <QMessageBox>
#include <QTemporaryDir>
#include <QTimer>
#include <QWidget>
#include <functional>
#include <type_traits>

#include "bridge.h"
#include "control_socket.h"
#include "file_watch.h"
#include "host_app.h"
#include "scheme_handler.h"
#include "theme_apply.h"

static QJsonObject parse(const QString &json) { return QJsonDocument::fromJson(json.toUtf8()).object(); }

// Runs a blocking bridge call and closes whichever dialog it opens.
struct DialogRun {
  QJsonObject result;
  QString dialogClass;
  QString title;
};

static DialogRun withDialog(const std::function<QString()> &call, const std::function<void(QWidget *)> &close) {
  DialogRun run;
  QTimer poll;
  QObject::connect(&poll, &QTimer::timeout, [&]() {
    QWidget *dialog = QApplication::activeModalWidget();
    if (!dialog) return;
    poll.stop();
    run.dialogClass = dialog->metaObject()->className();
    run.title = dialog->windowTitle();
    close(dialog);
  });
  poll.start(20);
  run.result = parse(call());
  return run;
}

static void cancel(QWidget *dialog) { dialog->close(); }

class TestSaveDialog : public QObject {
  Q_OBJECT
private:
  SchemeHandler *scheme_ = nullptr;
  FileWatch *watch_ = nullptr;
  ThemeApply *theme_ = nullptr;
  ControlSocket *socket_ = nullptr;
  ExoffBridge *bridge_ = nullptr;
  QTemporaryDir dir_;

private slots:
  void initTestCase() {
    QVERIFY(dir_.isValid());
    QVERIFY(qobject_cast<QApplication *>(QCoreApplication::instance()));
    scheme_ = new SchemeHandler(this);
    watch_ = new FileWatch(this);
    theme_ = new ThemeApply(this);
    socket_ = new ControlSocket(this);
    bridge_ = new ExoffBridge(scheme_, watch_, theme_, socket_, this);
    bridge_->setLaunch(QString(), true);
    QCOMPARE(bridge_->currentKind(), QString("untitled"));
  }

  void saveUntitledOpensDialogAndReturnsPath() {
    const QString target = dir_.filePath("gingerbread.excalidraw");
    const DialogRun run = withDialog([&]() { return bridge_->pickSave(target); }, [](QWidget *dialog) {
      auto *fileDialog = qobject_cast<QFileDialog *>(dialog);
      QMetaObject::invokeMethod(fileDialog, "accept");
    });
    QCOMPARE(run.dialogClass, QString("QFileDialog"));
    QCOMPARE(run.title, QString("Save drawing"));
    QVERIFY(run.result.value("ok").toBool());
    QVERIFY(!run.result.value("cancelled").toBool());
    QCOMPARE(run.result.value("path").toString(), target);
  }

  void cancellingSaveIsNotACrash() {
    const DialogRun run = withDialog([&]() { return bridge_->pickSave("drawing.excalidraw"); }, cancel);
    QCOMPARE(run.dialogClass, QString("QFileDialog"));
    QVERIFY(run.result.value("cancelled").toBool());
  }


  void exportSuggestionUsesDrawingFolderAndName() {
    const QString drawing = dir_.filePath("gingerbread-house.excalidraw");
    QFile file(drawing);
    QVERIFY(file.open(QIODevice::WriteOnly));
    file.write("{}");
    file.close();
    bridge_->setDocumentPath(drawing);

    QString directory;
    QString selected;
    const DialogRun run = withDialog([&]() { return bridge_->pickExport("gingerbread-house.png", "png"); }, [&](QWidget *dialog) {
      auto *fileDialog = qobject_cast<QFileDialog *>(dialog);
      directory = fileDialog->directory().absolutePath();
      selected = fileDialog->selectedFiles().value(0);
      QCOMPARE(fileDialog->acceptMode(), QFileDialog::AcceptSave);
      dialog->close();
    });
    QCOMPARE(run.title, QString("Export"));
    QCOMPARE(QFileInfo(directory).canonicalFilePath(), QFileInfo(dir_.path()).canonicalFilePath());
    QCOMPARE(QFileInfo(selected).fileName(), QString("gingerbread-house.png"));
  }

  void exportUntitledSuggestionUsesDrawingName() {
    const QString drawing = dir_.filePath("gingerbread-house.excalidraw");
    if (!QFileInfo::exists(drawing)) {
      QFile file(drawing);
      QVERIFY(file.open(QIODevice::WriteOnly));
      file.write("{}");
    }
    bridge_->setDocumentPath(drawing);
    QString selected;
    const DialogRun run = withDialog([&]() { return bridge_->pickExport("Untitled-2026-12-29-0833.png", "png"); }, [&](QWidget *dialog) {
      auto *fileDialog = qobject_cast<QFileDialog *>(dialog);
      selected = fileDialog->selectedFiles().value(0);
      QCOMPARE(fileDialog->acceptMode(), QFileDialog::AcceptSave);
      QCOMPARE(fileDialog->defaultSuffix(), QString("png"));
      dialog->close();
    });
    QCOMPARE(run.title, QString("Export"));
    QCOMPARE(QFileInfo(selected).fileName(), QString("gingerbread-house.png"));
  }

  void writeExportRejectsUnsafeTargets() {
    const QString png = dir_.filePath("ok.png");
    const QByteArray payload = QByteArray("png-bytes");
    const QString encoded = QString::fromLatin1(payload.toBase64());
    QVERIFY(parse(bridge_->writeExport(png, encoded, "png")).value("ok").toBool());
    QFile written(png);
    QVERIFY(written.open(QIODevice::ReadOnly));
    QCOMPARE(written.readAll(), payload);

    QVERIFY(!parse(bridge_->writeExport("relative.png", encoded, "png")).value("ok").toBool());
    QVERIFY(!parse(bridge_->writeExport(dir_.filePath("nope.txt"), encoded, "png")).value("ok").toBool());
    QVERIFY(!parse(bridge_->writeExport(dir_.filePath("bad.png"), QStringLiteral("@@@"), "png")).value("ok").toBool());
    QVERIFY(!parse(bridge_->writeExport(dir_.path(), encoded, "png")).value("ok").toBool());

    const QString link = dir_.filePath("link.png");
    QVERIFY(QFile::link(png, link));
    QVERIFY(!parse(bridge_->writeExport(link, encoded, "png")).value("ok").toBool());
  }

  void otherDialogsOpen() {
    QCOMPARE(withDialog([&]() { return bridge_->pickOpen(); }, cancel).title, QString("Open drawing"));
    QCOMPARE(withDialog([&]() { return bridge_->pickExport("drawing.png", "png"); }, cancel).title, QString("Export"));
    QCOMPARE(withDialog([&]() { return bridge_->pickFolder(); }, cancel).title, QString("Choose Folder"));
    const DialogRun confirm = withDialog([&]() { return bridge_->confirmUnsaved("Untitled"); }, [](QWidget *dialog) {
      qobject_cast<QMessageBox *>(dialog)->done(QMessageBox::Cancel);
    });
    QCOMPARE(confirm.dialogClass, QString("QMessageBox"));
    QCOMPARE(confirm.result.value("choice").toString(), QString("cancel"));
  }
};

int main(int argc, char *argv[]) {
  if constexpr (!std::is_base_of_v<QApplication, ExoffApplication>) {
    qCritical("ExoffApplication must be a QApplication: ExoffBridge opens widget dialogs");
    return 1;
  } else {
    QTemporaryDir home;
    qputenv("HOME", home.path().toUtf8());
    qputenv("XDG_CONFIG_HOME", home.path().toUtf8());
    qputenv("QT_QPA_PLATFORM", "offscreen");
    qunsetenv("QT_QPA_PLATFORMTHEME");
    QCoreApplication::setAttribute(Qt::AA_DontUseNativeDialogs);
    ExoffApplication app(argc, argv);
    TestSaveDialog test;
    return QTest::qExec(&test, argc, argv);
  }
}

#include "test_save_dialog.moc"
