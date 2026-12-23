#include "file_watch.h"

#include "exoff_limits.h"
#include "scene_io.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <sys/stat.h>

FileWatch::FileWatch(QObject *parent) : QObject(parent) {
  coalesce_.setSingleShot(true);
  coalesce_.setInterval(150);
  connect(&watcher_, &QFileSystemWatcher::fileChanged, this, &FileWatch::onFsEvent);
  connect(&watcher_, &QFileSystemWatcher::directoryChanged, this, &FileWatch::onFsEvent);
  connect(&coalesce_, &QTimer::timeout, this, &FileWatch::decide);
}

void FileWatch::clear() {
  coalesce_.stop();
  if (!watcher_.files().isEmpty()) watcher_.removePaths(watcher_.files());
  if (!watcher_.directories().isEmpty()) watcher_.removePaths(watcher_.directories());
  documentPath_.clear();
  lastWrittenSha256_.clear();
  lastNotifiedSha256_.clear();
  pendingPath_.clear();
  watchedInode_ = 0;
  watchedDev_ = 0;
  emptyRetries_ = 0;
}

void FileWatch::watchDocument(const QString &path) {
  clear();
  documentPath_ = QFileInfo(path).absoluteFilePath();
  reattach();
}

void FileWatch::reattach() {
  if (documentPath_.isEmpty()) return;
  const QFileInfo info(documentPath_);
  const QString parent = info.absolutePath();
  if (QFileInfo::exists(parent) && !watcher_.directories().contains(parent)) watcher_.addPath(parent);
  const QString assets = parent + "/assets";
  if (QFileInfo::exists(assets) && !watcher_.directories().contains(assets)) watcher_.addPath(assets);

  struct stat st {};
  if (info.exists() && ::stat(QFile::encodeName(documentPath_).constData(), &st) == 0) {
    const quint64 inode = static_cast<quint64>(st.st_ino);
    const quint64 dev = static_cast<quint64>(st.st_dev);
    const bool alreadyWatched = watcher_.files().contains(documentPath_);
    if (!alreadyWatched || inode != watchedInode_ || dev != watchedDev_) {
      if (alreadyWatched) watcher_.removePath(documentPath_);
      watcher_.addPath(documentPath_);
      watchedInode_ = inode;
      watchedDev_ = dev;
    }
  } else {
    if (watcher_.files().contains(documentPath_)) watcher_.removePath(documentPath_);
    watchedInode_ = 0;
    watchedDev_ = 0;
  }
}

void FileWatch::onFsEvent(const QString &path) {
  pendingPath_ = path;
  emptyRetries_ = 0;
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
  QString readError;
  const QByteArray bytes = exoff::readFileBounded(documentPath_, exoff::kMaxDrawingBytes, &readError);
  if (!readError.isEmpty() && bytes.isEmpty()) return;
  if (bytes.isEmpty()) {
    if (emptyRetries_ < 5) {
      emptyRetries_ += 1;
      coalesce_.start();
    }
    return;
  }
  emptyRetries_ = 0;
  const QString hash = exoff::sha256Hex(bytes);
  if (exoff::isOwnWrite(bytes, lastWrittenSha256_)) {
    lastNotifiedSha256_ = hash;
    return;
  }
  if (hash == lastNotifiedSha256_) return;
  lastNotifiedSha256_ = hash;
  emit fileChanged(documentPath_, hash);
}
