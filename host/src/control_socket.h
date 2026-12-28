#pragma once

#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QString>
#include <QLocalServer>
#include <QLocalSocket>
#include <QObject>

class ControlSocket : public QObject {
  Q_OBJECT
public:
  explicit ControlSocket(QObject *parent = nullptr);
  ~ControlSocket() override;
  bool listen(const QString &path);
  void sendEvent(const QJsonObject &event);

signals:
  void clientConnected();
  void commandReceived(const QJsonObject &command);

private:
  void onNewConnection();
  void onReadyRead(QLocalSocket *client);
  void removeClient(QLocalSocket *client);

  QLocalServer server_;
  struct ChunkAssembly {
    bool active = false;
    QString requestId;
    int chunkCount = 0;
    int nextIndex = 0;
    qint64 bytes = 0;
    QJsonArray strokes;
    QJsonObject options;
  };
  struct ClientState {
    QByteArray buffer;
    ChunkAssembly assembly;
  };

  void handleLine(QLocalSocket *client, const QByteArray &line);
  void handleChunk(QLocalSocket *client, const QJsonObject &command);
  void sendTo(QLocalSocket *client, const QJsonObject &event);
  void dropAllAssemblies();

  QHash<QLocalSocket *, ClientState> clients_;
  QString path_;
};
