#include "file_watch.h"
#include "scene_io.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>

FileWatch::FileWatch(QObject *parent) : QObject(parent) {
  coalesce_.setSingleShot(true);
  coalesce_.setInterval(150);
  connect(&watcher_, &QFileSystemWatcher::fileChanged, this, &FileWatch::onFsEvent);
  connect(&watcher_, &QFileSystemWatcher::directoryChanged, this, &FileWatch::onFsEvent);
  connect(&coalesce_, &QTimer::timeout, this, &FileWatch::decide);
}

void FileWatch::clear() {
  if (!watcher_.files().isEmpty()) watcher_.removePaths(watcher_.files());
  if (!watcher_.directories().isEmpty()) watcher_.removePaths(watcher_.directories());
  documentPath_.clear();
  lastWrittenSha256_.clear();
  pendingPath_.clear();
}

void FileWatch::watchDocument(const QString &path) {
  clear();
  documentPath_ = QFileInfo(path).absoluteFilePath();
  reattach();
}

void FileWatch::reattach() {
  if (documentPath_.isEmpty()) return;
  const QFileInfo info(documentPath_);
  if (info.exists() && !watcher_.files().contains(documentPath_)) watcher_.addPath(documentPath_);
  const QString parent = info.absolutePath();
  if (QFileInfo::exists(parent) && !watcher_.directories().contains(parent)) watcher_.addPath(parent);
  const QString assets = parent + "/assets";
  if (QFileInfo::exists(assets) && !watcher_.directories().contains(assets)) watcher_.addPath(assets);
}

void FileWatch::onFsEvent(const QString &path) {
  pendingPath_ = path;
  reattach();
  coalesce_.start();
}

void FileWatch::decide() {
  if (documentPath_.isEmpty()) return;
  reattach();
  const QString assets = QFileInfo(documentPath_).absolutePath() + "/assets";
  if (pendingPath_ == assets || pendingPath_.startsWith(assets + "/")) {
    emit assetChanged(pendingPath_);
  }
  QFile file(documentPath_);
  if (!file.open(QIODevice::ReadOnly)) return;
  const QByteArray bytes = file.readAll();
  const QString hash = exoff::sha256Hex(bytes);
  if (exoff::isOwnWrite(bytes, lastWrittenSha256_)) return;
  emit fileChanged(documentPath_, hash);
}
