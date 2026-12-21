#include "theme_apply.h"

#include <QDir>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QtTest>

static void writeTextFile(const QString &path, const QString &text) {
  QDir().mkpath(QFileInfo(path).absolutePath());
  QFile f(path);
  QVERIFY(f.open(QIODevice::WriteOnly | QIODevice::Truncate));
  f.write(text.toUtf8());
  f.close();
}

class TestThemeApply : public QObject {
  Q_OBJECT
private slots:
  void parsesDarkAndLightToml() {
    const QJsonObject light = ThemeApply::parseColorsToml(
        QStringLiteral("mode = \"light\"\nbackground = \"#eff1f5\"\ndark_background = \"#e3e4e8\"\n"
                       "darker_background = \"#d7d8dc\"\nforeground = \"#4c4f69\"\n"
                       "accent = \"#1e66f5\"\nselection = \"#ccd0da\"\nmuted = \"#acb0be\"\n"),
        QStringLiteral("JetBrainsMono Nerd Font"));
    QCOMPARE(light.value("mode").toString(), QStringLiteral("light"));
    QCOMPARE(light.value("excalidrawTheme").toString(), QStringLiteral("light"));
    QCOMPARE(light.value("darker_background").toString(), QStringLiteral("#d7d8dc"));
    QCOMPARE(light.value("font_family").toString(), QStringLiteral("JetBrainsMono Nerd Font"));
  }

  void detectsDirectorySwapLikeOmarchyThemeSet() {
    QTemporaryDir tmp;
    QVERIFY(tmp.isValid());
    const QString currentDir = tmp.filePath("current");
    const QString themeDir = currentDir + "/theme";
    const QString nextThemeDir = currentDir + "/next-theme";

    writeTextFile(themeDir + "/colors.toml",
                  QStringLiteral("mode = \"dark\"\nbackground = \"#1a1b26\"\ndark_background = \"#13141c\"\n"
                                 "darker_background = \"#0e0e14\"\nforeground = \"#a9b1d6\"\n"
                                 "accent = \"#7aa2f7\"\nselection = \"#292e42\"\nmuted = \"#414868\"\n"));
    writeTextFile(currentDir + "/theme.generation", QStringLiteral("gen-1\n"));
    writeTextFile(currentDir + "/theme.name", QStringLiteral("tokyo-night\n"));

    ThemeApply apply;
    apply.watchOmarchyStateDir(currentDir, true);
    QCOMPARE(apply.backgroundColor(), QStringLiteral("#0e0e14"));

    QSignalSpy spy(&apply, &ThemeApply::themeJsonChanged);

    // Simulate omarchy-theme-set: stage next-theme, rm -rf theme, mv next-theme theme, write theme.generation
    writeTextFile(nextThemeDir + "/colors.toml",
                  QStringLiteral("mode = \"light\"\nbackground = \"#eff1f5\"\ndark_background = \"#e3e4e8\"\n"
                                 "darker_background = \"#d7d8dc\"\nforeground = \"#4c4f69\"\n"
                                 "accent = \"#1e66f5\"\nselection = \"#ccd0da\"\nmuted = \"#acb0be\"\n"));
    QVERIFY(QDir(themeDir).removeRecursively());
    QVERIFY(QDir().rename(nextThemeDir, themeDir));
    writeTextFile(currentDir + "/theme.generation", QStringLiteral("gen-2\n"));
    writeTextFile(currentDir + "/theme.name", QStringLiteral("catppuccin-latte\n"));

    QVERIFY(spy.wait(2000));
    QCOMPARE(apply.backgroundColor(), QStringLiteral("#d7d8dc"));
    const QJsonObject obj = QJsonDocument::fromJson(apply.themeJson().toUtf8()).object();
    QCOMPARE(obj.value("mode").toString(), QStringLiteral("light"));
    QCOMPARE(obj.value("background").toString(), QStringLiteral("#eff1f5"));

    // Verify a second consecutive swap ALSO triggers (watcher was properly re-armed!)
    spy.clear();
    writeTextFile(nextThemeDir + "/colors.toml",
                  QStringLiteral("mode = \"dark\"\nbackground = \"#1a1b26\"\ndark_background = \"#13141c\"\n"
                                 "darker_background = \"#0e0e14\"\nforeground = \"#a9b1d6\"\n"
                                 "accent = \"#7aa2f7\"\nselection = \"#292e42\"\nmuted = \"#414868\"\n"));
    QVERIFY(QDir(themeDir).removeRecursively());
    QVERIFY(QDir().rename(nextThemeDir, themeDir));
    writeTextFile(currentDir + "/theme.generation", QStringLiteral("gen-3\n"));
    writeTextFile(currentDir + "/theme.name", QStringLiteral("tokyo-night\n"));

    QVERIFY(spy.wait(2000));
    QCOMPARE(apply.backgroundColor(), QStringLiteral("#0e0e14"));
    const QJsonObject obj2 = QJsonDocument::fromJson(apply.themeJson().toUtf8()).object();
    QCOMPARE(obj2.value("mode").toString(), QStringLiteral("dark"));
  }
};

QTEST_MAIN(TestThemeApply)
#include "test_theme_apply.moc"
