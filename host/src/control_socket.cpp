#include "control_socket.h"

#include "exoff_limits.h"

#include <QFile>
#include <QFileDevice>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonValue>
#include <QStringDecoder>
#include <cmath>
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
    clients_.insert(next, ClientState());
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
  QByteArray &buffer = it.value().buffer;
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
    handleLine(client, line);
    // The handler may have dropped this client (protocol abuse).
    it = clients_.find(client);
    if (it == clients_.end()) return;
    buffer = it.value().buffer;
  }
}

void ControlSocket::sendTo(QLocalSocket *client, const QJsonObject &event) {
  if (!client || client->state() != QLocalSocket::ConnectedState) return;
  QByteArray line = QJsonDocument(event).toJson(QJsonDocument::Compact);
  line.append('\n');
  client->write(line);
  client->flush();
}

void ControlSocket::dropAllAssemblies() {
  for (auto it = clients_.begin(); it != clients_.end(); ++it) it.value().assembly = ChunkAssembly();
}

static bool isStrictUtf8(const QByteArray &line) {
  QStringDecoder decoder(QStringDecoder::Utf8, QStringConverter::Flag::Stateless);
  const QString decoded = decoder.decode(line);
  Q_UNUSED(decoded);
  return !decoder.hasError();
}

static bool jsonInteger(const QJsonValue &value, int *out) {
  if (!value.isDouble()) return false;
  const double d = value.toDouble();
  if (!std::isfinite(d) || d != std::floor(d) || d < 0 || d > 1e9) return false;
  *out = static_cast<int>(d);
  return true;
}

void ControlSocket::handleLine(QLocalSocket *client, const QByteArray &line) {
  if (line.trimmed().isEmpty()) return;
  if (!isStrictUtf8(line)) {
    // Invalid UTF-8 is never a valid command; drop the client.
    removeClient(client);
    client->abort();
    return;
  }
  QJsonParseError parseError;
  const QJsonDocument doc = QJsonDocument::fromJson(line, &parseError);
  if (parseError.error != QJsonParseError::NoError || !doc.isObject()) {
    QJsonObject err;
    err.insert(QStringLiteral("event"), QStringLiteral("draw-error"));
    err.insert(QStringLiteral("error"), QStringLiteral("malformed control message: expected one JSON object per line"));
    sendTo(client, err);
    auto it = clients_.find(client);
    if (it != clients_.end()) it.value().assembly = ChunkAssembly();
    return;
  }
  const QJsonObject command = doc.object();
  const QString cmd = command.value(QStringLiteral("cmd")).toString();
  if (cmd == QLatin1String("draw-strokes-chunk")) {
    handleChunk(client, command);
    return;
  }
  if (cmd == QLatin1String("cancel-draw")) {
    // Stop also discards drawings that are still being uploaded in chunks.
    dropAllAssemblies();
  }
  emit commandReceived(command);
}

void ControlSocket::handleChunk(QLocalSocket *client, const QJsonObject &command) {
  auto it = clients_.find(client);
  if (it == clients_.end()) return;
  ChunkAssembly &assembly = it.value().assembly;

  const auto fail = [&](const QString &error) {
    QJsonObject err;
    err.insert(QStringLiteral("event"), QStringLiteral("draw-error"));
    if (command.value(QStringLiteral("requestId")).isString()) {
      err.insert(QStringLiteral("requestId"), command.value(QStringLiteral("requestId")).toString());
    }
    err.insert(QStringLiteral("error"), error);
    assembly = ChunkAssembly();
    sendTo(client, err);
  };

  if (!command.value(QStringLiteral("requestId")).isString() ||
      command.value(QStringLiteral("requestId")).toString().isEmpty() ||
      command.value(QStringLiteral("requestId")).toString().size() > exoff::kMaxRequestIdLength) {
    fail(QStringLiteral("chunked drawing requires a requestId string"));
    return;
  }
  const QString requestId = command.value(QStringLiteral("requestId")).toString();
  int chunkIndex = -1;
  int chunkCount = -1;
  if (!jsonInteger(command.value(QStringLiteral("chunkIndex")), &chunkIndex) ||
      !jsonInteger(command.value(QStringLiteral("chunkCount")), &chunkCount) ||
      chunkCount < 1 || chunkCount > exoff::kMaxDrawChunks || chunkIndex >= chunkCount) {
    fail(QStringLiteral("invalid chunk index or chunk count"));
    return;
  }
  if (!command.value(QStringLiteral("strokes")).isArray()) {
    fail(QStringLiteral("chunk strokes must be an array"));
    return;
  }

  if (chunkIndex == 0) {
    assembly = ChunkAssembly();
    assembly.active = true;
    assembly.requestId = requestId;
    assembly.chunkCount = chunkCount;
    for (const char *key : {"mode", "durationMs", "pauseMs", "fitToContent"}) {
      const QLatin1String k(key);
      if (command.contains(k)) assembly.options.insert(k, command.value(k));
    }
  } else if (!assembly.active || assembly.requestId != requestId ||
             assembly.chunkCount != chunkCount || assembly.nextIndex != chunkIndex) {
    fail(QStringLiteral("unexpected drawing chunk: chunks must arrive in order for one request"));
    return;
  }

  const QJsonArray strokes = command.value(QStringLiteral("strokes")).toArray();
  assembly.bytes += QJsonDocument(strokes).toJson(QJsonDocument::Compact).size();
  if (assembly.bytes > exoff::kMaxAssembledDrawBytes) {
    fail(QStringLiteral("chunked drawing exceeds the assembled size limit"));
    return;
  }
  for (const QJsonValue &stroke : strokes) assembly.strokes.append(stroke);
  if (assembly.strokes.size() > exoff::kMaxStrokeCount) {
    fail(QStringLiteral("stroke count exceeds limit"));
    return;
  }
  assembly.nextIndex += 1;

  if (assembly.nextIndex < assembly.chunkCount) return;

  QJsonObject full = assembly.options;
  full.insert(QStringLiteral("cmd"), QStringLiteral("draw-strokes"));
  full.insert(QStringLiteral("requestId"), assembly.requestId);
  full.insert(QStringLiteral("strokes"), assembly.strokes);
  assembly = ChunkAssembly();
  emit commandReceived(full);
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
