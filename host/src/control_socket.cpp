#include "control_socket.h"

#include <QFile>
#include <QFileDevice>
#include <QJsonDocument>
#include <QJsonObject>

ControlSocket::ControlSocket(QObject *parent) : QObject(parent) {
  connect(&server_, &QLocalServer::newConnection, this, &ControlSocket::onNewConnection);
}

bool ControlSocket::listen(const QString &path) {
  path_ = path;
  QFile::remove(path);
  server_.setSocketOptions(QLocalServer::UserAccessOption);
  if (!server_.listen(path)) return false;
  return QFile::setPermissions(path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
}

void ControlSocket::onNewConnection() {
  if (client_) {
    client_->disconnectFromServer();
    client_->deleteLater();
  }
  client_ = server_.nextPendingConnection();
  buffer_.clear();
  connect(client_, &QLocalSocket::readyRead, this, &ControlSocket::onReadyRead);
}

void ControlSocket::onReadyRead() {
  if (!client_) return;
  buffer_.append(client_->readAll());
  while (true) {
    const int nl = buffer_.indexOf('\n');
    if (nl < 0) break;
    const QByteArray line = buffer_.left(nl);
    buffer_.remove(0, nl + 1);
    const QJsonDocument doc = QJsonDocument::fromJson(line);
    if (doc.isObject()) emit commandReceived(doc.object());
  }
}

void ControlSocket::sendEvent(const QJsonObject &event) {
  if (!client_ || client_->state() != QLocalSocket::ConnectedState) return;
  QByteArray line = QJsonDocument(event).toJson(QJsonDocument::Compact);
  line.append('\n');
  client_->write(line);
  client_->flush();
}
