#include "stroke_validate.h"

#include "exoff_limits.h"

#include <QJsonArray>
#include <QRegularExpression>
#include <cmath>

namespace exoff {

namespace {

bool isFiniteDouble(const QJsonValue &val, double *out) {
  if (!val.isDouble()) return false;
  const double d = val.toDouble();
  if (!std::isfinite(d)) return false;
  if (out) *out = d;
  return true;
}

}  // namespace

bool isValidStrokeColor(const QString &color) {
  if (color == QStringLiteral("transparent")) return true;
  static const QRegularExpression hexRe(
      QStringLiteral("^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$"));
  return hexRe.match(color).hasMatch();
}

StrokeValidationResult validateDrawStrokesCommand(const QJsonObject &command) {
  StrokeValidationResult res;
  if (command.value(QStringLiteral("cmd")).toString() != QStringLiteral("draw-strokes")) {
    res.error = QStringLiteral("cmd must be draw-strokes");
    return res;
  }

  QJsonObject normalized;
  normalized.insert(QStringLiteral("cmd"), QStringLiteral("draw-strokes"));

  if (command.contains(QStringLiteral("requestId")) && !command.value(QStringLiteral("requestId")).isNull()) {
    if (!command.value(QStringLiteral("requestId")).isString()) {
      res.error = QStringLiteral("requestId must be a string");
      return res;
    }
    const QString reqId = command.value(QStringLiteral("requestId")).toString();
    if (reqId.size() > kMaxRequestIdLength) {
      res.error = QStringLiteral("requestId exceeds maximum length");
      return res;
    }
    if (!reqId.isEmpty()) normalized.insert(QStringLiteral("requestId"), reqId);
  }

  QString mode = QStringLiteral("append");
  if (command.contains(QStringLiteral("mode")) && !command.value(QStringLiteral("mode")).isNull()) {
    if (!command.value(QStringLiteral("mode")).isString()) {
      res.error = QStringLiteral("mode must be 'append' or 'replace'");
      return res;
    }
    mode = command.value(QStringLiteral("mode")).toString();
    if (mode != QStringLiteral("append") && mode != QStringLiteral("replace")) {
      res.error = QStringLiteral("mode must be 'append' or 'replace'");
      return res;
    }
  }
  normalized.insert(QStringLiteral("mode"), mode);

  if (command.contains(QStringLiteral("durationMs")) && !command.value(QStringLiteral("durationMs")).isNull()) {
    double durationMs = 0.0;
    if (!isFiniteDouble(command.value(QStringLiteral("durationMs")), &durationMs) ||
        durationMs < 0.0 || durationMs > kMaxDrawDurationMs) {
      res.error = QStringLiteral("durationMs out of bounds");
      return res;
    }
    normalized.insert(QStringLiteral("durationMs"), durationMs);
  }

  if (command.contains(QStringLiteral("pauseMs")) && !command.value(QStringLiteral("pauseMs")).isNull()) {
    double pauseMs = 0.0;
    if (!isFiniteDouble(command.value(QStringLiteral("pauseMs")), &pauseMs) ||
        pauseMs < 0.0 || pauseMs > kMaxDrawPauseMs) {
      res.error = QStringLiteral("pauseMs out of bounds");
      return res;
    }
    normalized.insert(QStringLiteral("pauseMs"), pauseMs);
  }

  bool fitToContent = true;
  if (command.contains(QStringLiteral("fitToContent")) && !command.value(QStringLiteral("fitToContent")).isNull()) {
    if (!command.value(QStringLiteral("fitToContent")).isBool()) {
      res.error = QStringLiteral("fitToContent must be a boolean");
      return res;
    }
    fitToContent = command.value(QStringLiteral("fitToContent")).toBool();
  }
  normalized.insert(QStringLiteral("fitToContent"), fitToContent);

  if (!command.value(QStringLiteral("strokes")).isArray()) {
    res.error = QStringLiteral("strokes must be a non-empty array");
    return res;
  }
  const QJsonArray rawStrokes = command.value(QStringLiteral("strokes")).toArray();
  if (rawStrokes.isEmpty()) {
    res.error = QStringLiteral("strokes must not be empty");
    return res;
  }
  if (rawStrokes.size() > kMaxStrokeCount) {
    res.error = QStringLiteral("stroke count exceeds limit");
    return res;
  }

  int totalPoints = 0;
  QJsonArray normalizedStrokes;

  for (int i = 0; i < rawStrokes.size(); ++i) {
    if (!rawStrokes.at(i).isObject()) {
      res.error = QStringLiteral("stroke %1 must be an object").arg(i);
      return res;
    }
    const QJsonObject rawStroke = rawStrokes.at(i).toObject();
    if (!rawStroke.value(QStringLiteral("points")).isArray()) {
      res.error = QStringLiteral("stroke %1 points must be a non-empty array").arg(i);
      return res;
    }
    const QJsonArray rawPoints = rawStroke.value(QStringLiteral("points")).toArray();
    if (rawPoints.isEmpty()) {
      res.error = QStringLiteral("stroke %1 points must not be empty").arg(i);
      return res;
    }
    if (rawPoints.size() > kMaxPointsPerStroke) {
      res.error = QStringLiteral("stroke %1 exceeds maximum points per stroke").arg(i);
      return res;
    }
    totalPoints += rawPoints.size();
    if (totalPoints > kMaxTotalStrokePoints) {
      res.error = QStringLiteral("total stroke points exceed limit");
      return res;
    }

    QJsonArray normPoints;
    for (int p = 0; p < rawPoints.size(); ++p) {
      if (!rawPoints.at(p).isArray()) {
        res.error = QStringLiteral("stroke %1 point %2 must be [x, y]").arg(i).arg(p);
        return res;
      }
      const QJsonArray pt = rawPoints.at(p).toArray();
      if (pt.size() != 2) {
        res.error = QStringLiteral("stroke %1 point %2 must have 2 coordinates").arg(i).arg(p);
        return res;
      }
      double x = 0.0;
      double y = 0.0;
      if (!isFiniteDouble(pt.at(0), &x) || !isFiniteDouble(pt.at(1), &y) ||
          std::fabs(x) > kMaxCoordinateAbs || std::fabs(y) > kMaxCoordinateAbs) {
        res.error = QStringLiteral("stroke %1 point %2 coordinates out of bounds").arg(i).arg(p);
        return res;
      }
      QJsonArray normPt;
      normPt.append(x);
      normPt.append(y);
      normPoints.append(normPt);
    }

    QJsonObject normStroke;
    normStroke.insert(QStringLiteral("points"), normPoints);

    bool hasPressures = false;
    if (rawStroke.contains(QStringLiteral("pressures")) && !rawStroke.value(QStringLiteral("pressures")).isNull()) {
      if (!rawStroke.value(QStringLiteral("pressures")).isArray()) {
        res.error = QStringLiteral("stroke %1 pressures must be an array").arg(i);
        return res;
      }
      const QJsonArray rawPressures = rawStroke.value(QStringLiteral("pressures")).toArray();
      if (rawPressures.size() != rawPoints.size()) {
        res.error = QStringLiteral("stroke %1 pressures length must match points length").arg(i);
        return res;
      }
      QJsonArray normPressures;
      for (int p = 0; p < rawPressures.size(); ++p) {
        double pr = 0.0;
        if (!isFiniteDouble(rawPressures.at(p), &pr) || pr < 0.0 || pr > 1.0) {
          res.error = QStringLiteral("stroke %1 pressure %2 out of bounds [0, 1]").arg(i).arg(p);
          return res;
        }
        normPressures.append(pr);
      }
      normStroke.insert(QStringLiteral("pressures"), normPressures);
      hasPressures = true;
    }

    if (rawStroke.contains(QStringLiteral("strokeColor")) && !rawStroke.value(QStringLiteral("strokeColor")).isNull()) {
      if (!rawStroke.value(QStringLiteral("strokeColor")).isString()) {
        res.error = QStringLiteral("stroke %1 strokeColor must be a string").arg(i);
        return res;
      }
      const QString color = rawStroke.value(QStringLiteral("strokeColor")).toString();
      if (!isValidStrokeColor(color)) {
        res.error = QStringLiteral("stroke %1 has invalid strokeColor").arg(i);
        return res;
      }
      normStroke.insert(QStringLiteral("strokeColor"), color);
    }

    if (rawStroke.contains(QStringLiteral("strokeWidth")) && !rawStroke.value(QStringLiteral("strokeWidth")).isNull()) {
      double width = 0.0;
      if (!isFiniteDouble(rawStroke.value(QStringLiteral("strokeWidth")), &width) ||
          width < kMinStrokeWidth || width > kMaxStrokeWidth) {
        res.error = QStringLiteral("stroke %1 strokeWidth out of bounds").arg(i);
        return res;
      }
      normStroke.insert(QStringLiteral("strokeWidth"), width);
    }

    if (rawStroke.contains(QStringLiteral("opacity")) && !rawStroke.value(QStringLiteral("opacity")).isNull()) {
      double opacity = 0.0;
      if (!isFiniteDouble(rawStroke.value(QStringLiteral("opacity")), &opacity) ||
          opacity < kMinStrokeOpacity || opacity > kMaxStrokeOpacity) {
        res.error = QStringLiteral("stroke %1 opacity out of bounds").arg(i);
        return res;
      }
      normStroke.insert(QStringLiteral("opacity"), opacity);
    }

    if (rawStroke.contains(QStringLiteral("roughness")) && !rawStroke.value(QStringLiteral("roughness")).isNull()) {
      double roughness = 0.0;
      if (!isFiniteDouble(rawStroke.value(QStringLiteral("roughness")), &roughness) ||
          roughness < kMinStrokeRoughness || roughness > kMaxStrokeRoughness) {
        res.error = QStringLiteral("stroke %1 roughness out of bounds").arg(i);
        return res;
      }
      normStroke.insert(QStringLiteral("roughness"), roughness);
    }

    if (rawStroke.contains(QStringLiteral("simulatePressure")) &&
        !rawStroke.value(QStringLiteral("simulatePressure")).isNull()) {
      if (!rawStroke.value(QStringLiteral("simulatePressure")).isBool()) {
        res.error = QStringLiteral("stroke %1 simulatePressure must be a boolean").arg(i);
        return res;
      }
      normStroke.insert(QStringLiteral("simulatePressure"),
                        rawStroke.value(QStringLiteral("simulatePressure")).toBool());
    } else {
      normStroke.insert(QStringLiteral("simulatePressure"), !hasPressures);
    }

    normalizedStrokes.append(normStroke);
  }

  normalized.insert(QStringLiteral("strokes"), normalizedStrokes);
  res.ok = true;
  res.normalized = normalized;
  return res;
}

}  // namespace exoff
