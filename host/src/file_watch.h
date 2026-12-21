#pragma once

#include <QFileSystemWatcher>
#include <QObject>
#include <QTimer>

class FileWatch : public QObject {
  Q_OBJECT
public:
  explicit FileWatch(QObject *parent = nullptr);
  void watchDocument(const QString &path);
  void clear();
  QString documentPath() const { return documentPath_; }

signals:
  void fileChanged(const QString &path, const QString &sha256);
  void assetChanged(const QString &path);

private:
  void reattach();
  void onFsEvent(const QString &path);
  void decide();

  QFileSystemWatcher watcher_;
  QTimer coalesce_;
  QString documentPath_;
  QString lastWrittenSha256_;
  QString pendingPath_;

public:
  void setLastWrittenSha256(const QString &sha256) { lastWrittenSha256_ = sha256; }
  QString lastWrittenSha256() const { return lastWrittenSha256_; }
};
