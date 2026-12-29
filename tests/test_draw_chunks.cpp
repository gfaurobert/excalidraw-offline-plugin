#include <QtTest>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLocalSocket>
#include <QSignalSpy>
#include <QTemporaryDir>

#include "control_socket.h"
#include "exoff_limits.h"
#include "stroke_validate.h"

static QJsonArray strokeArray(int count, int points) {
  QJsonArray strokes;
  for (int s = 0; s < count; ++s) {
    QJsonArray pts;
    for (int p = 0; p < points; ++p) {
      pts.append(QJsonArray{static_cast<double>(p), static_cast<double>(s)});
    }
    strokes.append(QJsonObject{{"points", pts}});
  }
  return strokes;
}

static QByteArray line(const QJsonObject &obj) {
  return QJsonDocument(obj).toJson(QJsonDocument::Compact) + '\n';
}

class TestDrawChunks : public QObject {
  Q_OBJECT
private:
  QTemporaryDir dir_;
  QString sockPath_;

  static QList<QJsonObject> readEvents(QLocalSocket &client, int waitMs = 300) {
    QList<QJsonObject> events;
    QByteArray buf;
    const qint64 deadline = QDateTime::currentMSecsSinceEpoch() + waitMs;
    while (QDateTime::currentMSecsSinceEpoch() < deadline) {
      client.waitForReadyRead(50);
      buf += client.readAll();
    }
    for (const QByteArray &l : buf.split('\n')) {
      if (l.trimmed().isEmpty()) continue;
      events.append(QJsonDocument::fromJson(l).object());
    }
    return events;
  }

private slots:
  void init() {
    QVERIFY(dir_.isValid());
    sockPath_ = dir_.filePath(QString("chunks-%1.sock").arg(QDateTime::currentMSecsSinceEpoch()));
  }

  void assemblesOrderedChunksIntoOneValidatedCommand() {
    ControlSocket server;
    QVERIFY(server.listen(sockPath_));
    QSignalSpy cmdSpy(&server, &ControlSocket::commandReceived);
    QLocalSocket client;
    client.connectToServer(sockPath_);
    QVERIFY(client.waitForConnected(1000));

    for (int i = 0; i < 3; ++i) {
      QJsonObject chunk{{"cmd", "draw-strokes-chunk"}, {"requestId", "job-1"}, {"chunkIndex", i}, {"chunkCount", 3},
                        {"strokes", strokeArray(2, 3)}};
      if (i == 0) {
        chunk.insert("mode", "replace");
        chunk.insert("durationMs", 4000);
      }
      client.write(line(chunk));
      client.flush();
      QTest::qWait(30);
      QCOMPARE(cmdSpy.count(), i == 2 ? 1 : 0);
    }
    const QJsonObject full = cmdSpy.at(0).at(0).toJsonObject();
    QCOMPARE(full.value("cmd").toString(), QString("draw-strokes"));
    QCOMPARE(full.value("requestId").toString(), QString("job-1"));
    QCOMPARE(full.value("mode").toString(), QString("replace"));
    QCOMPARE(full.value("durationMs").toDouble(), 4000.0);
    QCOMPARE(full.value("strokes").toArray().size(), 6);
    const auto validated = exoff::validateDrawStrokesCommand(full);
    QVERIFY2(validated.ok, qPrintable(validated.error));
  }

  void rejectsOutOfOrderChunksWithoutEmittingACommand() {
    ControlSocket server;
    QVERIFY(server.listen(sockPath_));
    QSignalSpy cmdSpy(&server, &ControlSocket::commandReceived);
    QLocalSocket client;
    client.connectToServer(sockPath_);
    QVERIFY(client.waitForConnected(1000));

    client.write(line(QJsonObject{{"cmd", "draw-strokes-chunk"}, {"requestId", "a"}, {"chunkIndex", 0}, {"chunkCount", 3},
                                  {"strokes", strokeArray(1, 2)}}));
    client.write(line(QJsonObject{{"cmd", "draw-strokes-chunk"}, {"requestId", "a"}, {"chunkIndex", 2}, {"chunkCount", 3},
                                  {"strokes", strokeArray(1, 2)}}));
    client.flush();
    QTest::qWait(200);
    const auto events = readEvents(client);
    QCOMPARE(cmdSpy.count(), 0);
    bool sawError = false;
    for (const auto &ev : events) {
      if (ev.value("event").toString() == "draw-error") sawError = true;
    }
    QVERIFY(sawError);

    // Invalid chunk metadata
    client.write(line(QJsonObject{{"cmd", "draw-strokes-chunk"}, {"requestId", "b"}, {"chunkIndex", 0},
                                  {"chunkCount", exoff::kMaxDrawChunks + 1}, {"strokes", strokeArray(1, 2)}}));
    client.write(line(QJsonObject{{"cmd", "draw-strokes-chunk"}, {"chunkIndex", 0}, {"chunkCount", 1},
                                  {"strokes", strokeArray(1, 2)}}));
    client.write(line(QJsonObject{{"cmd", "draw-strokes-chunk"}, {"requestId", "c"}, {"chunkIndex", 0.5}, {"chunkCount", 1},
                                  {"strokes", strokeArray(1, 2)}}));
    client.flush();
    QTest::qWait(200);
    readEvents(client);
    QCOMPARE(cmdSpy.count(), 0);
  }

  void cancelDrawDiscardsAnUnfinishedUpload() {
    ControlSocket server;
    QVERIFY(server.listen(sockPath_));
    QSignalSpy cmdSpy(&server, &ControlSocket::commandReceived);
    QLocalSocket uploader;
    uploader.connectToServer(sockPath_);
    QVERIFY(uploader.waitForConnected(1000));
    uploader.write(line(QJsonObject{{"cmd", "draw-strokes-chunk"}, {"requestId", "slow"}, {"chunkIndex", 0}, {"chunkCount", 2},
                                    {"strokes", strokeArray(1, 2)}}));
    uploader.flush();
    QTest::qWait(50);

    // Stop arrives from another client while chunks are still being sent.
    QLocalSocket stopper;
    stopper.connectToServer(sockPath_);
    QVERIFY(stopper.waitForConnected(1000));
    stopper.write("{\"cmd\":\"cancel-draw\"}\n");
    stopper.flush();
    QTRY_COMPARE(cmdSpy.count(), 1);
    QCOMPARE(cmdSpy.at(0).at(0).toJsonObject().value("cmd").toString(), QString("cancel-draw"));

    uploader.write(line(QJsonObject{{"cmd", "draw-strokes-chunk"}, {"requestId", "slow"}, {"chunkIndex", 1}, {"chunkCount", 2},
                                    {"strokes", strokeArray(1, 2)}}));
    uploader.flush();
    QTest::qWait(100);
    // The discarded upload never becomes a draw command.
    QCOMPARE(cmdSpy.count(), 1);
  }

  void disconnectMidUploadDropsThePartialDrawing() {
    ControlSocket server;
    QVERIFY(server.listen(sockPath_));
    QSignalSpy cmdSpy(&server, &ControlSocket::commandReceived);
    {
      QLocalSocket client;
      client.connectToServer(sockPath_);
      QVERIFY(client.waitForConnected(1000));
      client.write(line(QJsonObject{{"cmd", "draw-strokes-chunk"}, {"requestId", "gone"}, {"chunkIndex", 0}, {"chunkCount", 2},
                                    {"strokes", strokeArray(1, 2)}}));
      client.write("{\"cmd\":\"draw-strokes-chu");  // partial frame
      client.flush();
      QTest::qWait(50);
      client.abort();
    }
    QTest::qWait(50);
    QLocalSocket other;
    other.connectToServer(sockPath_);
    QVERIFY(other.waitForConnected(1000));
    other.write(line(QJsonObject{{"cmd", "draw-strokes-chunk"}, {"requestId", "gone"}, {"chunkIndex", 1}, {"chunkCount", 2},
                                 {"strokes", strokeArray(1, 2)}}));
    other.flush();
    QTest::qWait(100);
    QCOMPARE(cmdSpy.count(), 0);
  }

  void rejectsMalformedJsonAndInvalidUtf8ButKeepsServing() {
    ControlSocket server;
    QVERIFY(server.listen(sockPath_));
    QSignalSpy cmdSpy(&server, &ControlSocket::commandReceived);
    QLocalSocket client;
    client.connectToServer(sockPath_);
    QVERIFY(client.waitForConnected(1000));

    client.write("{not json\n");
    client.write("[1, 2, 3]\n");
    client.flush();
    QTest::qWait(200);
    auto events = readEvents(client);
    int errors = 0;
    for (const auto &ev : events) {
      if (ev.value("event").toString() == "draw-error") errors++;
    }
    QCOMPARE(errors, 2);
    QCOMPARE(cmdSpy.count(), 0);
    QCOMPARE(client.state(), QLocalSocket::ConnectedState);

    // Split frame: delivered only once the newline arrives.
    client.write("{\"cmd\":\"can");
    client.flush();
    QTest::qWait(50);
    QCOMPARE(cmdSpy.count(), 0);
    client.write("cel-draw\"}\n");
    client.flush();
    QTRY_COMPARE(cmdSpy.count(), 1);

    QByteArray bad = "{\"cmd\":\"cancel-draw\",\"x\":\"";
    bad.append(static_cast<char>(0xff));
    bad.append(static_cast<char>(0xfe));
    bad.append("\"}\n");
    client.write(bad);
    client.flush();
    QTRY_COMPARE(client.state(), QLocalSocket::UnconnectedState);
    QCOMPARE(cmdSpy.count(), 1);

    QLocalSocket again;
    again.connectToServer(sockPath_);
    QVERIFY(again.waitForConnected(1000));
    again.write("{\"cmd\":\"theme\"}\n");
    again.flush();
    QTRY_COMPARE(cmdSpy.count(), 2);
  }

  void enforcesClientLimit() {
    ControlSocket server;
    QVERIFY(server.listen(sockPath_));
    QList<QLocalSocket *> clients;
    for (int i = 0; i < exoff::kMaxControlSocketClients; ++i) {
      auto *c = new QLocalSocket(this);
      c->connectToServer(sockPath_);
      QVERIFY(c->waitForConnected(1000));
      clients.append(c);
    }
    QTest::qWait(100);
    QLocalSocket extra;
    extra.connectToServer(sockPath_);
    QVERIFY(extra.waitForConnected(1000));
    QTRY_COMPARE(extra.state(), QLocalSocket::UnconnectedState);
    for (auto *c : clients) QCOMPARE(c->state(), QLocalSocket::ConnectedState);
    qDeleteAll(clients);
  }

  void acceptsValuesAtLimitsAndRejectsValuesJustAbove() {
    auto command = [](const QJsonArray &strokes) {
      return QJsonObject{{"cmd", "draw-strokes"}, {"strokes", strokes}};
    };
    QVERIFY(exoff::validateDrawStrokesCommand(command(strokeArray(exoff::kMaxStrokeCount, 1))).ok);
    QVERIFY(!exoff::validateDrawStrokesCommand(command(strokeArray(exoff::kMaxStrokeCount + 1, 1))).ok);

    QVERIFY(exoff::validateDrawStrokesCommand(command(strokeArray(1, exoff::kMaxPointsPerStroke))).ok);
    QVERIFY(!exoff::validateDrawStrokesCommand(command(strokeArray(1, exoff::kMaxPointsPerStroke + 1))).ok);

    QJsonArray total = strokeArray(8, exoff::kMaxTotalStrokePoints / 8);
    QVERIFY(exoff::validateDrawStrokesCommand(command(total)).ok);
    total.append(strokeArray(1, 1).at(0));
    QVERIFY(!exoff::validateDrawStrokesCommand(command(total)).ok);

    auto withPoint = [&](double x) {
      QJsonArray pts{QJsonArray{x, 0.0}, QJsonArray{1.0, 1.0}};
      return command(QJsonArray{QJsonObject{{"points", pts}}});
    };
    QVERIFY(exoff::validateDrawStrokesCommand(withPoint(exoff::kMaxCoordinateAbs)).ok);
    QVERIFY(exoff::validateDrawStrokesCommand(withPoint(-exoff::kMaxCoordinateAbs)).ok);
    QVERIFY(!exoff::validateDrawStrokesCommand(withPoint(exoff::kMaxCoordinateAbs + 0.5)).ok);

    auto withStyle = [&](const char *key, double v) {
      QJsonObject stroke = strokeArray(1, 2).at(0).toObject();
      stroke.insert(key, v);
      return command(QJsonArray{stroke});
    };
    QVERIFY(exoff::validateDrawStrokesCommand(withStyle("strokeWidth", exoff::kMinStrokeWidth)).ok);
    QVERIFY(exoff::validateDrawStrokesCommand(withStyle("strokeWidth", exoff::kMaxStrokeWidth)).ok);
    QVERIFY(!exoff::validateDrawStrokesCommand(withStyle("strokeWidth", exoff::kMaxStrokeWidth + 0.01)).ok);
    QVERIFY(exoff::validateDrawStrokesCommand(withStyle("opacity", 0)).ok);
    QVERIFY(exoff::validateDrawStrokesCommand(withStyle("opacity", 100)).ok);
    QVERIFY(!exoff::validateDrawStrokesCommand(withStyle("opacity", 100.5)).ok);
    QVERIFY(exoff::validateDrawStrokesCommand(withStyle("roughness", 3)).ok);
    QVERIFY(!exoff::validateDrawStrokesCommand(withStyle("roughness", 3.01)).ok);

    QJsonObject timing = command(strokeArray(1, 2));
    timing.insert("durationMs", exoff::kMaxDrawDurationMs);
    timing.insert("pauseMs", exoff::kMaxDrawPauseMs);
    QVERIFY(exoff::validateDrawStrokesCommand(timing).ok);
    timing.insert("durationMs", exoff::kMaxDrawDurationMs + 1);
    QVERIFY(!exoff::validateDrawStrokesCommand(timing).ok);
    timing.insert("durationMs", 10);
    timing.insert("pauseMs", exoff::kMaxDrawPauseMs + 1);
    QVERIFY(!exoff::validateDrawStrokesCommand(timing).ok);

    QJsonObject color = strokeArray(1, 2).at(0).toObject();
    color.insert("strokeColor", "#abcd");
    QVERIFY(exoff::validateDrawStrokesCommand(command(QJsonArray{color})).ok);
    color.insert("strokeColor", "rgb(0,0,0)");
    QVERIFY(!exoff::validateDrawStrokesCommand(command(QJsonArray{color})).ok);
  }
};

QTEST_MAIN(TestDrawChunks)
#include "test_draw_chunks.moc"
