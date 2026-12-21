#pragma once

#include <QFileSystemWatcher>
#include <QJsonObject>
#include <QObject>
#include <QString>
#include <QTimer>

class ThemeApply : public QObject {
  Q_OBJECT
  Q_PROPERTY(QString themeJson READ themeJson NOTIFY themeJsonChanged)
  Q_PROPERTY(QString backgroundColor READ backgroundColor NOTIFY themeJsonChanged)
public:
  explicit ThemeApply(QObject *parent = nullptr);
  QString themeJson() const { return themeJson_; }
  QString backgroundColor() const { return backgroundColor_; }
  QString path() const { return path_; }
  bool loadFile(const QString &path);
  bool loadColorsTomlFile(const QString &tomlPath);
  void watchOmarchyStateDir(const QString &stateCurrentDir, bool loadImmediately = false);

  static QJsonObject parseColorsToml(const QString &text, const QString &fontFamily = QString());

signals:
  void themeJsonChanged();

private:
  bool applyThemeObject(const QJsonObject &obj);
  void rearmOmarchyWatchers();
  void handleOmarchyChange();

  QString themeJson_;
  QString backgroundColor_;
  QString path_;
  QString fontFamily_;
  QString stateCurrentDir_;
  QFileSystemWatcher watcher_;
  QTimer debounceTimer_;
};
