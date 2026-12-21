#include "scheme_handler.h"
#include "scene_io.h"

#include <QBuffer>
#include <QFile>
#include <QFileInfo>
#include <QMimeDatabase>
#include <QUrl>
#include <QWebEngineUrlRequestJob>

SchemeHandler::SchemeHandler(QObject *parent) : QWebEngineUrlSchemeHandler(parent) {}

void SchemeHandler::setAppRoot(const QString &appRoot) { appRoot_ = appRoot; }
void SchemeHandler::setAssetRoot(const QString &assetRoot) { assetRoot_ = assetRoot; }

void SchemeHandler::requestStarted(QWebEngineUrlRequestJob *job) {
  const QUrl url = job->requestUrl();
  const QString host = url.host();
  QString relative = QUrl::fromPercentEncoding(url.path().toUtf8());
  if (relative.startsWith('/')) relative = relative.mid(1);
  if (relative.isEmpty() && host == "app") relative = "index.html";

  QString root;
  if (host == "app") root = appRoot_;
  else if (host == "asset") root = assetRoot_;
  else {
    job->fail(QWebEngineUrlRequestJob::UrlNotFound);
    return;
  }
  if (root.isEmpty()) {
    job->fail(QWebEngineUrlRequestJob::UrlNotFound);
    return;
  }

  QString resolved;
  QString error;
  if (!exoff::confinePath(root, relative, &resolved, &error)) {
    job->fail(QWebEngineUrlRequestJob::RequestDenied);
    return;
  }
  QFile *file = new QFile(resolved);
  if (!file->open(QIODevice::ReadOnly)) {
    delete file;
    job->fail(QWebEngineUrlRequestJob::UrlNotFound);
    return;
  }
  const QMimeDatabase mimeDb;
  const QByteArray mime = mimeDb.mimeTypeForFile(resolved).name().toUtf8();
  job->reply(mime, file);
}
