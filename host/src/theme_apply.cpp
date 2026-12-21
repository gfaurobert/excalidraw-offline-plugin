#include "theme_apply.h"

#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>

ThemeApply::ThemeApply(QObject *parent) : QObject(parent) {
  themeJson_ = QStringLiteral(
      "{\"mode\":\"dark\",\"excalidrawTheme\":\"dark\",\"background\":\"#1a1b26\","
      "\"dark_background\":\"#13141c\",\"darker_background\":\"#0e0e14\","
      "\"foreground\":\"#a9b1d6\",\"accent\":\"#7aa2f7\",\"selection\":\"#292e42\",\"muted\":\"#414868\"}");
}

bool ThemeApply::loadFile(const QString &path) {
  path_ = path;
  QFile file(path);
  if (!file.open(QIODevice::ReadOnly)) return false;
  const QByteArray bytes = file.readAll();
  const QJsonDocument doc = QJsonDocument::fromJson(bytes);
  if (!doc.isObject()) return false;
  themeJson_ = QString::fromUtf8(QJsonDocument(doc.object()).toJson(QJsonDocument::Compact));
  emit themeJsonChanged();
  return true;
}
