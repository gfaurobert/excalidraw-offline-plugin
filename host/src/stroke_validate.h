#pragma once

#include <QJsonObject>
#include <QString>

namespace exoff {

struct StrokeValidationResult {
  bool ok = false;
  QString error;
  QJsonObject normalized;
};

StrokeValidationResult validateDrawStrokesCommand(const QJsonObject &command);
bool isValidStrokeColor(const QString &color);

}  // namespace exoff
