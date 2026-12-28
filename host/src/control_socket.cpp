#include "control_socket.h"

#include "exoff_limits.h"

#include <QFile>
#include <QFileDevice>
#include <QJsonDocument>
#include <QJsonObject>

ControlSocket::ControlSocket(QObject *parent) : QObject(parent) {
  connect(&server_, &QLocalServer::newConnection, this, &ControlSocket::onNewConnection);
}

ControlSocket::~ControlSocket() {
  const auto sockets = clients_.keys();
  clients_.clear();
  for (QLocalSocket *client : sockets) {
    client->disconnect(this);
    client->close();
  }
  server_.close();
  if (!path_.isEmpty()) QFile::remove(path_);
}

bool ControlSocket::listen(const QString &path) {
  path_ = path;
  QFile::remove(path);
  server_.setSocketOptions(QLocalServer::UserAccessOption);
  if (!server_.listen(path)) return false;
  return QFile::setPermissions(path, QFileDevice::ReadOwner | QFileDevice::WriteOwner);
}

void ControlSocket::onNewConnection() {
  while (QLocalSocket *next = server_.nextPendingConnection()) {
    if (clients_.size() >= exoff::kMaxControlSocketClients) {
      next->abort();
      next->deleteLater();
      continue;
    }
    clients_.insert(next, QByteArray());
    connect(next, &QLocalSocket::readyRead, this, [this, next]() { onReadyRead(next); });
    connect(next, &QLocalSocket::disconnected, this, [this, next]() { removeClient(next); });
    emit clientConnected();
  }
}

void ControlSocket::removeClient(QLocalSocket *client) {
  if (!clients_.contains(client)) return;
  clients_.remove(client);
  client->disconnect(this);
  client->deleteLater();
}

void ControlSocket::onReadyRead(QLocalSocket *client) {
  auto it = clients_.find(client);
  if (it == clients_.end()) return;
  QByteArray &buffer = it.value();
  buffer.append(client->readAll());
  if (buffer.size() > exoff::kMaxControlSocketBufferBytes) {
    buffer.clear();
    clients_.remove(client);
    client->disconnect(this);
    client->abort();
    client->deleteLater();
    return;
  }
  while (true) {
    const int nl = buffer.indexOf('\n');
    if (nl < 0) break;
    const QByteArray line = buffer.left(nl);
    buffer.remove(0, nl + 1);
    const QJsonDocument doc = QJsonDocument::fromJson(line);
    if (doc.isObject()) emit commandReceived(doc.object());
  }
}

void ControlSocket::sendEvent(const QJsonObject &event) {
  if (clients_.isEmpty()) return;
  QByteArray line = QJsonDocument(event).toJson(QJsonDocument::Compact);
  line.append('\n');
  const auto sockets = clients_.keys();
  for (QLocalSocket *client : sockets) {
    if (client->state() != QLocalSocket::ConnectedState) continue;
    client->write(line);
    client->flush();
  }
}
