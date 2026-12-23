#pragma once

#include <QJsonObject>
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
  void onReadyRead();

  QLocalServer server_;
  QLocalSocket *client_ = nullptr;
  QByteArray buffer_;
  QString path_;
};
