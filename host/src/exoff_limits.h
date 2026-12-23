#pragma once

#include <QtGlobal>

namespace exoff {

// Maximum size for a single .excalidraw document read from disk.
inline constexpr qint64 kMaxDrawingBytes = 64 * 1024 * 1024;
// Embedded/binary assets referenced from a scene file.
inline constexpr qint64 kMaxAssetBytes = 32 * 1024 * 1024;
// Maximum cumulative asset bytes materialized for a single drawing.
inline constexpr qint64 kMaxTotalAssetBytes = 64 * 1024 * 1024;
// Buffered bytes on the per-session control socket (one newline-delimited JSON line).
inline constexpr qint64 kMaxControlSocketBufferBytes = 1024 * 1024;
// File ids persisted under assets/ when saving a scene.
inline constexpr int kMaxAssetIdLength = 128;

}  // namespace exoff
