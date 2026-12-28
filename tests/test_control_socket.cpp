#include <QtTest>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLocalSocket>
#include <QSignalSpy>
#include <QTemporaryDir>

#include "control_socket.h"
#include "exoff_limits.h"

class TestControlSocket : public QObject {
  Q_OBJECT
private slots:
  void emitsClientConnectedOnInitialAndReconnectAndCleansUp() {
    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    const QString sockPath = dir.filePath("host-test.sock");

    {
      ControlSocket server;
      QVERIFY(server.listen(sockPath));
      QVERIFY(QFileInfo::exists(sockPath));

      QSignalSpy connectedSpy(&server, &ControlSocket::clientConnected);
      QSignalSpy cmdSpy(&server, &ControlSocket::commandReceived);

      // First connection
      QLocalSocket c1;
      c1.connectToServer(sockPath);
      QVERIFY(c1.waitForConnected(1000));
      QVERIFY(connectedSpy.count() == 1 || connectedSpy.wait(1000));
      QCOMPARE(connectedSpy.count(), 1);

      // Server -> client event
      QJsonObject ev;
      ev.insert("event", "ready");
      ev.insert("pid", 1234);
      server.sendEvent(ev);
      QVERIFY(c1.waitForReadyRead(1000));
      const QJsonObject got = QJsonDocument::fromJson(c1.readAll().trimmed()).object();
      QCOMPARE(got.value("event").toString(), QString("ready"));
      QCOMPARE(got.value("pid").toInt(), 1234);

      // Client -> server command
      c1.write("{\"cmd\":\"reload\"}\n");
      c1.flush();
      QVERIFY(cmdSpy.count() == 1 || cmdSpy.wait(1000));
      QCOMPARE(cmdSpy.at(0).at(0).toJsonObject().value("cmd").toString(), QString("reload"));

      c1.disconnectFromServer();
      QTest::qWait(50);

      // Reconnect (simulating QuickShell reload)
      QLocalSocket c2;
      c2.connectToServer(sockPath);
      QVERIFY(c2.waitForConnected(1000));
      QVERIFY(connectedSpy.count() == 2 || connectedSpy.wait(1000));
      QCOMPARE(connectedSpy.count(), 2);
      c2.disconnectFromServer();
    }

    // Socket file must be cleaned up when ControlSocket is destroyed
    QVERIFY(!QFileInfo::exists(sockPath));
  }

  void disconnectsWhenInputBufferExceedsLimit() {
    QTemporaryDir dir;
    const QString sockPath = dir.filePath("host-limit.sock");
    ControlSocket server;
    QVERIFY(server.listen(sockPath));

    QLocalSocket client;
    client.connectToServer(sockPath);
    QVERIFY(client.waitForConnected(1000));

    QSignalSpy disconnectedSpy(&client, &QLocalSocket::disconnected);
    const qint64 payload = exoff::kMaxControlSocketBufferBytes + 1;
    client.write(QByteArray(static_cast<int>(payload), 'x'));
    client.flush();
    QVERIFY(disconnectedSpy.wait(5000));
  }

  void supportsMultipleConcurrentClientsWithoutDisconnectingExisting() {
    QTemporaryDir dir;
    const QString sockPath = dir.filePath("host-multi.sock");
    ControlSocket server;
    QVERIFY(server.listen(sockPath));

    QSignalSpy connectedSpy(&server, &ControlSocket::clientConnected);
    QSignalSpy cmdSpy(&server, &ControlSocket::commandReceived);

    QLocalSocket c1;
    c1.connectToServer(sockPath);
    QVERIFY(c1.waitForConnected(1000));

    QLocalSocket c2;
    c2.connectToServer(sockPath);
    QVERIFY(c2.waitForConnected(1000));

    QTRY_COMPARE(connectedSpy.count(), 2);

    // c1 must remain connected when c2 joins
    QCOMPARE(c1.state(), QLocalSocket::ConnectedState);
    QCOMPARE(c2.state(), QLocalSocket::ConnectedState);

    // Events broadcast to both clients
    QJsonObject ev;
    ev.insert("event", "draw-started");
    ev.insert("requestId", "req-1");
    server.sendEvent(ev);
    QVERIFY(c1.waitForReadyRead(1000));
    QVERIFY(c2.waitForReadyRead(1000));
    QCOMPARE(QJsonDocument::fromJson(c1.readAll().trimmed()).object().value("requestId").toString(), QString("req-1"));
    QCOMPARE(QJsonDocument::fromJson(c2.readAll().trimmed()).object().value("requestId").toString(), QString("req-1"));

    // Both clients can send commands
    c2.write("{\"cmd\":\"cancel-draw\"}\n");
    c2.flush();
    QVERIFY(cmdSpy.count() == 1 || cmdSpy.wait(1000));
    QCOMPARE(cmdSpy.at(0).at(0).toJsonObject().value("cmd").toString(), QString("cancel-draw"));

    c1.disconnectFromServer();
    c2.disconnectFromServer();
  }
};

QTEST_MAIN(TestControlSocket)
#include "test_control_socket.moc"
