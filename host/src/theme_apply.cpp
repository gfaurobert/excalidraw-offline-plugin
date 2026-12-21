#include "theme_apply.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QHash>
#include <QJsonDocument>
#include <QRegularExpression>

namespace {

bool isHexColor(const QString &value) {
  static const QRegularExpression re(QStringLiteral("^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$"));
  return re.match(value).hasMatch();
}

QString stripComment(const QString &line) {
  bool inQuote = false;
  QChar quote;
  QString out;
  out.reserve(line.size());
  for (int i = 0; i < line.size(); ++i) {
    const QChar ch = line.at(i);
    if ((ch == '"' || ch == '\'') && (!inQuote || ch == quote)) {
      inQuote = !inQuote;
      quote = inQuote ? ch : QChar();
      out.append(ch);
      continue;
    }
    if (ch == '#' && !inQuote) break;
    out.append(ch);
  }
  return out;
}

QString unquote(const QString &value) {
  if (value.size() >= 2) {
    const QChar first = value.front();
    const QChar last = value.back();
    if ((first == '"' && last == '"') || (first == '\'' && last == '\'')) {
      return value.mid(1, value.size() - 2);
    }
  }
  return value;
}

const QHash<QString, QString> &fallbackColors() {
  static const QHash<QString, QString> colors = {
      {QStringLiteral("background"), QStringLiteral("#1a1b26")},
      {QStringLiteral("dark_background"), QStringLiteral("#13141c")},
      {QStringLiteral("darker_background"), QStringLiteral("#0e0e14")},
      {QStringLiteral("foreground"), QStringLiteral("#a9b1d6")},
      {QStringLiteral("accent"), QStringLiteral("#7aa2f7")},
      {QStringLiteral("selection"), QStringLiteral("#292e42")},
      {QStringLiteral("muted"), QStringLiteral("#414868")},
  };
  return colors;
}

}  // namespace

ThemeApply::ThemeApply(QObject *parent) : QObject(parent) {
  backgroundColor_ = QStringLiteral("#0e0e14");
  themeJson_ = QStringLiteral(
      "{\"mode\":\"dark\",\"excalidrawTheme\":\"dark\",\"background\":\"#1a1b26\","
      "\"dark_background\":\"#13141c\",\"darker_background\":\"#0e0e14\","
      "\"foreground\":\"#a9b1d6\",\"accent\":\"#7aa2f7\",\"selection\":\"#292e42\",\"muted\":\"#414868\"}");

  debounceTimer_.setSingleShot(true);
  debounceTimer_.setInterval(60);
  connect(&debounceTimer_, &QTimer::timeout, this, &ThemeApply::handleOmarchyChange);
  connect(&watcher_, &QFileSystemWatcher::directoryChanged, this, [this](const QString &) {
    debounceTimer_.start();
  });
  connect(&watcher_, &QFileSystemWatcher::fileChanged, this, [this](const QString &) {
    debounceTimer_.start();
  });
}

QJsonObject ThemeApply::parseColorsToml(const QString &text, const QString &fontFamily) {
  QHash<QString, QString> values;
  const QStringList lines = text.split(QRegularExpression(QStringLiteral("\\r?\\n")));
  for (const QString &rawLine : lines) {
    const QString line = stripComment(rawLine).trimmed();
    if (line.isEmpty()) continue;
    const int eq = line.indexOf('=');
    if (eq < 0) continue;
    const QString key = line.left(eq).trimmed();
    const QString val = unquote(line.mid(eq + 1).trimmed());
    values.insert(key, val);
  }

  QString mode = QStringLiteral("dark");
  const QString rawMode = values.value(QStringLiteral("mode"));
  const QString rawLegacy = values.value(QStringLiteral("theme_type"));
  if (rawMode == QLatin1String("light") || rawMode == QLatin1String("dark")) {
    mode = rawMode;
  } else if (rawLegacy == QLatin1String("light") || rawLegacy == QLatin1String("dark")) {
    mode = rawLegacy;
  }

  auto resolveColor = [&](const QString &key) -> QString {
    const QString v = values.value(key);
    return isHexColor(v) ? v : fallbackColors().value(key);
  };

  QJsonObject obj;
  obj.insert(QStringLiteral("mode"), mode);
  obj.insert(QStringLiteral("excalidrawTheme"), mode == QLatin1String("light") ? QStringLiteral("light") : QStringLiteral("dark"));
  obj.insert(QStringLiteral("background"), resolveColor(QStringLiteral("background")));
  obj.insert(QStringLiteral("dark_background"), resolveColor(QStringLiteral("dark_background")));
  obj.insert(QStringLiteral("darker_background"), resolveColor(QStringLiteral("darker_background")));
  obj.insert(QStringLiteral("foreground"), resolveColor(QStringLiteral("foreground")));
  obj.insert(QStringLiteral("accent"), resolveColor(QStringLiteral("accent")));
  obj.insert(QStringLiteral("selection"), resolveColor(QStringLiteral("selection")));
  obj.insert(QStringLiteral("muted"), resolveColor(QStringLiteral("muted")));
  if (!fontFamily.trimmed().isEmpty()) {
    obj.insert(QStringLiteral("font_family"), fontFamily.trimmed());
  }
  return obj;
}

bool ThemeApply::applyThemeObject(const QJsonObject &obj) {
  const QString nextJson = QString::fromUtf8(QJsonDocument(obj).toJson(QJsonDocument::Compact));
  const QString bg = obj.value(QStringLiteral("darker_background")).toString();
  const QString nextBg = isHexColor(bg) ? bg : QStringLiteral("#0e0e14");
  if (nextJson == themeJson_ && nextBg == backgroundColor_) return true;
  themeJson_ = nextJson;
  backgroundColor_ = nextBg;
  emit themeJsonChanged();
  return true;
}

bool ThemeApply::loadFile(const QString &path) {
  path_ = path;
  QFile file(path);
  if (!file.open(QIODevice::ReadOnly)) return false;
  const QByteArray bytes = file.readAll();
  const QJsonDocument doc = QJsonDocument::fromJson(bytes);
  if (!doc.isObject()) return false;
  QJsonObject obj = doc.object();
  const QString font = obj.value(QStringLiteral("font_family")).toString().trimmed();
  if (!font.isEmpty()) {
    fontFamily_ = font;
  } else if (!fontFamily_.isEmpty()) {
    obj.insert(QStringLiteral("font_family"), fontFamily_);
  }
  return applyThemeObject(obj);
}

bool ThemeApply::loadColorsTomlFile(const QString &tomlPath) {
  QFile file(tomlPath);
  if (!file.open(QIODevice::ReadOnly)) return false;
  const QString text = QString::fromUtf8(file.readAll());
  return applyThemeObject(parseColorsToml(text, fontFamily_));
}

void ThemeApply::watchOmarchyStateDir(const QString &stateCurrentDir, bool loadImmediately) {
  stateCurrentDir_ = stateCurrentDir;
  rearmOmarchyWatchers();
  if (loadImmediately) {
    const QString colorsPath = QDir(stateCurrentDir_).filePath(QStringLiteral("theme/colors.toml"));
    if (QFileInfo::exists(colorsPath)) {
      loadColorsTomlFile(colorsPath);
    }
  }
}

void ThemeApply::rearmOmarchyWatchers() {
  if (!watcher_.files().isEmpty()) watcher_.removePaths(watcher_.files());
  if (!watcher_.directories().isEmpty()) watcher_.removePaths(watcher_.directories());
  if (stateCurrentDir_.isEmpty()) return;

  const QDir dir(stateCurrentDir_);
  if (dir.exists()) watcher_.addPath(dir.absolutePath());

  const QString themeDir = dir.filePath(QStringLiteral("theme"));
  if (QDir(themeDir).exists()) watcher_.addPath(themeDir);

  const QStringList files = {
      dir.filePath(QStringLiteral("theme.generation")),
      dir.filePath(QStringLiteral("theme.name")),
      dir.filePath(QStringLiteral("theme/colors.toml")),
  };
  for (const QString &f : files) {
    if (QFileInfo::exists(f)) watcher_.addPath(f);
  }
}

void ThemeApply::handleOmarchyChange() {
  rearmOmarchyWatchers();
  if (stateCurrentDir_.isEmpty()) return;
  const QString colorsPath = QDir(stateCurrentDir_).filePath(QStringLiteral("theme/colors.toml"));
  if (QFileInfo::exists(colorsPath)) {
    loadColorsTomlFile(colorsPath);
  }
}
