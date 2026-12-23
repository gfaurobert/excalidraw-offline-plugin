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
  if (client_) {
    client_->disconnect(this);
    client_->close();
    client_ = nullptr;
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
  if (client_) {
    client_->disconnect(this);
    client_->close();
    client_->deleteLater();
    client_ = nullptr;
  }
  QLocalSocket *next = server_.nextPendingConnection();
  if (!next) return;
  client_ = next;
  buffer_.clear();
  connect(next, &QLocalSocket::readyRead, this, &ControlSocket::onReadyRead);
  connect(next, &QLocalSocket::disconnected, this, [this, next]() {
    if (client_ == next) client_ = nullptr;
    next->deleteLater();
  });
  emit clientConnected();
}

void ControlSocket::onReadyRead() {
  if (!client_) return;
  buffer_.append(client_->readAll());
  if (buffer_.size() > exoff::kMaxControlSocketBufferBytes) {
    buffer_.clear();
    client_->abort();
    return;
  }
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
