#pragma once

#include <QFileSystemWatcher>
#include <QObject>
#include <QTimer>

class FileWatch : public QObject {
  Q_OBJECT
public:
  explicit FileWatch(QObject *parent = nullptr);
  void watchDocument(const QString &path);
  void reattach();
  void clear();
  QString documentPath() const { return documentPath_; }

  void setLastWrittenSha256(const QString &sha256) {
    lastWrittenSha256_ = sha256;
    lastNotifiedSha256_ = sha256;
  }
  QString lastWrittenSha256() const { return lastWrittenSha256_; }

signals:
  void fileChanged(const QString &path, const QString &sha256);
  void assetChanged(const QString &path);

private:
  void onFsEvent(const QString &path);
  void decide();

  QFileSystemWatcher watcher_;
  QTimer coalesce_;
  QString documentPath_;
  QString lastWrittenSha256_;
  QString lastNotifiedSha256_;
  QString pendingPath_;
  quint64 watchedInode_ = 0;
  quint64 watchedDev_ = 0;
  int emptyRetries_ = 0;
};
