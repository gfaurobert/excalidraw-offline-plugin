#include <QtTest>
#include <QJsonArray>
#include <QJsonObject>

#include "exoff_limits.h"
#include "stroke_validate.h"

static QJsonObject makeValidStroke(int numPoints = 3) {
  QJsonArray pts;
  for (int i = 0; i < numPoints; ++i) {
    QJsonArray pt;
    pt.append(static_cast<double>(i * 10));
    pt.append(static_cast<double>(i * 5));
    pts.append(pt);
  }
  QJsonObject stroke;
  stroke.insert("points", pts);
  stroke.insert("strokeColor", "#1e1e1e");
  stroke.insert("strokeWidth", 2.5);
  stroke.insert("opacity", 90);
  stroke.insert("roughness", 1);
  return stroke;
}

class TestStrokeValidate : public QObject {
  Q_OBJECT
private slots:
  void acceptsValidPayloadAndNormalizesDefaults() {
    QJsonObject cmd;
    cmd.insert("cmd", "draw-strokes");
    cmd.insert("requestId", "job-42");
    cmd.insert("extraUntrustedField", "dropped");
    QJsonArray strokes;
    strokes.append(makeValidStroke(3));
    cmd.insert("strokes", strokes);

    const auto res = exoff::validateDrawStrokesCommand(cmd);
    QVERIFY2(res.ok, qPrintable(res.error));
    QCOMPARE(res.normalized.value("cmd").toString(), QString("draw-strokes"));
    QCOMPARE(res.normalized.value("requestId").toString(), QString("job-42"));
    QCOMPARE(res.normalized.value("mode").toString(), QString("append"));
    QCOMPARE(res.normalized.value("fitToContent").toBool(), true);
    QVERIFY(!res.normalized.contains("extraUntrustedField"));
    const QJsonObject normStroke = res.normalized.value("strokes").toArray().at(0).toObject();
    QCOMPARE(normStroke.value("simulatePressure").toBool(), true);
  }

  void acceptsPressuresAndSetsSimulatePressureFalseByDefault() {
    QJsonObject stroke = makeValidStroke(2);
    QJsonArray pressures;
    pressures.append(0.2);
    pressures.append(0.8);
    stroke.insert("pressures", pressures);

    QJsonObject cmd;
    cmd.insert("cmd", "draw-strokes");
    cmd.insert("mode", "replace");
    cmd.insert("durationMs", 1500);
    cmd.insert("pauseMs", 80);
    cmd.insert("fitToContent", false);
    QJsonArray strokes;
    strokes.append(stroke);
    cmd.insert("strokes", strokes);

    const auto res = exoff::validateDrawStrokesCommand(cmd);
    QVERIFY2(res.ok, qPrintable(res.error));
    QCOMPARE(res.normalized.value("mode").toString(), QString("replace"));
    QCOMPARE(res.normalized.value("fitToContent").toBool(), false);
    const QJsonObject normStroke = res.normalized.value("strokes").toArray().at(0).toObject();
    QCOMPARE(normStroke.value("simulatePressure").toBool(), false);
  }

  void rejectsEmptyStrokesOrBadMode() {
    QJsonObject cmd;
    cmd.insert("cmd", "draw-strokes");
    cmd.insert("strokes", QJsonArray());
    QVERIFY(!exoff::validateDrawStrokesCommand(cmd).ok);

    QJsonArray strokes;
    strokes.append(makeValidStroke(2));
    cmd.insert("strokes", strokes);
    cmd.insert("mode", "overwrite");
    QVERIFY(!exoff::validateDrawStrokesCommand(cmd).ok);
  }

  void rejectsExceedingStrokeCountCap() {
    QJsonArray strokes;
    for (int i = 0; i < exoff::kMaxStrokeCount + 1; ++i) {
      strokes.append(makeValidStroke(1));
    }
    QJsonObject cmd;
    cmd.insert("cmd", "draw-strokes");
    cmd.insert("strokes", strokes);
    const auto res = exoff::validateDrawStrokesCommand(cmd);
    QVERIFY(!res.ok);
    QVERIFY(res.error.contains("stroke count"));
  }

  void rejectsExceedingPointsCaps() {
    QJsonArray strokes;
    strokes.append(makeValidStroke(exoff::kMaxPointsPerStroke + 1));
    QJsonObject cmd;
    cmd.insert("cmd", "draw-strokes");
    cmd.insert("strokes", strokes);
    QVERIFY(!exoff::validateDrawStrokesCommand(cmd).ok);

    // Total points cap across multiple strokes
    QJsonArray manyStrokes;
    const int perStroke = 4000;
    const int count = (exoff::kMaxTotalStrokePoints / perStroke) + 2;
    for (int i = 0; i < count; ++i) {
      manyStrokes.append(makeValidStroke(perStroke));
    }
    cmd.insert("strokes", manyStrokes);
    const auto res = exoff::validateDrawStrokesCommand(cmd);
    QVERIFY(!res.ok);
    QVERIFY(res.error.contains("total stroke points"));
  }

  void rejectsInvalidColorsPressuresAndCoordinates() {
    QVERIFY(exoff::isValidStrokeColor("#fff"));
    QVERIFY(exoff::isValidStrokeColor("#1a2b3c"));
    QVERIFY(exoff::isValidStrokeColor("#1a2b3cff"));
    QVERIFY(exoff::isValidStrokeColor("transparent"));
    QVERIFY(!exoff::isValidStrokeColor("red"));
    QVERIFY(!exoff::isValidStrokeColor("url(javascript:alert(1))"));
    QVERIFY(!exoff::isValidStrokeColor("#12345"));

    // Bad color in command
    {
      QJsonObject stroke = makeValidStroke(2);
      stroke.insert("strokeColor", "javascript:alert(1)");
      QJsonArray strokes;
      strokes.append(stroke);
      QJsonObject cmd;
      cmd.insert("cmd", "draw-strokes");
      cmd.insert("strokes", strokes);
      QVERIFY(!exoff::validateDrawStrokesCommand(cmd).ok);
    }

    // Out-of-bounds coordinate
    {
      QJsonArray pt;
      pt.append(exoff::kMaxCoordinateAbs + 1.0);
      pt.append(0.0);
      QJsonArray pts;
      pts.append(pt);
      QJsonObject stroke;
      stroke.insert("points", pts);
      QJsonArray strokes;
      strokes.append(stroke);
      QJsonObject cmd;
      cmd.insert("cmd", "draw-strokes");
      cmd.insert("strokes", strokes);
      QVERIFY(!exoff::validateDrawStrokesCommand(cmd).ok);
    }

    // Mismatched pressures length
    {
      QJsonObject stroke = makeValidStroke(3);
      QJsonArray pressures;
      pressures.append(0.5);
      stroke.insert("pressures", pressures);
      QJsonArray strokes;
      strokes.append(stroke);
      QJsonObject cmd;
      cmd.insert("cmd", "draw-strokes");
      cmd.insert("strokes", strokes);
      QVERIFY(!exoff::validateDrawStrokesCommand(cmd).ok);
    }

    // Out-of-range strokeWidth and opacity
    {
      QJsonObject stroke = makeValidStroke(2);
      stroke.insert("strokeWidth", 0.0);
      QJsonArray strokes;
      strokes.append(stroke);
      QJsonObject cmd;
      cmd.insert("cmd", "draw-strokes");
      cmd.insert("strokes", strokes);
      QVERIFY(!exoff::validateDrawStrokesCommand(cmd).ok);
    }
    {
      QJsonObject stroke = makeValidStroke(2);
      stroke.insert("opacity", 150);
      QJsonArray strokes;
      strokes.append(stroke);
      QJsonObject cmd;
      cmd.insert("cmd", "draw-strokes");
      cmd.insert("strokes", strokes);
      QVERIFY(!exoff::validateDrawStrokesCommand(cmd).ok);
    }
  }
};

QTEST_MAIN(TestStrokeValidate)
#include "test_stroke_validate.moc"
