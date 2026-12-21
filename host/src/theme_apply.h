#pragma once

#include <QObject>
#include <QString>

class ThemeApply : public QObject {
  Q_OBJECT
  Q_PROPERTY(QString themeJson READ themeJson NOTIFY themeJsonChanged)
public:
  explicit ThemeApply(QObject *parent = nullptr);
  QString themeJson() const { return themeJson_; }
  QString path() const { return path_; }
  bool loadFile(const QString &path);

signals:
  void themeJsonChanged();

private:
  QString themeJson_;
  QString path_;
};
