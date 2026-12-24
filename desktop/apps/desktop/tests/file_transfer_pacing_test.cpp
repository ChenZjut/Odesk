#include <chrono>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

#include "file_transfer_core.h"

int main() {
  namespace fs = std::filesystem;
  using namespace odesk;
  using namespace odesk::file_transfer;
  using namespace std::chrono_literals;
  const auto now = Session::Clock::now();
  const auto folder = fs::temp_directory_path() /
      ("odesk-pacing-" + std::to_string(now.time_since_epoch().count()));
  if (!fs::create_directory(folder)) return 1;
  const auto path = folder / "payload.bin";
  struct Cleanup {
    fs::path file;
    ~Cleanup() {
      std::error_code ignored;
      fs::remove(file, ignored);
      fs::remove(file.parent_path(), ignored);
    }
  } cleanup{path};
  std::string source(5 * 4096 + 3, 'a');
  for (size_t i = 0; i < source.size(); ++i) source[i] = static_cast<char>(i % 251);
  if (!(std::ofstream(path, std::ios::binary) << source)) return 2;

  std::vector<char> deferred;
  std::string received;
  int attempts = 0;
  Session sender([&](const char*, const char* bytes, size_t size) {
    if (++attempts == 1) {
      deferred.assign(bytes, bytes + size);
      return kRetryLater;
    }
    if (attempts == 2 && std::vector<char>(bytes, bytes + size) != deferred) return -1;
    FileChunkView chunk;
    if (!DecodeFileChunk(bytes, size, &chunk) || chunk.payload_size > 4096 ||
        chunk.header.offset != received.size() || chunk.header.file_id != 17) return -1;
    received.append(chunk.payload, chunk.payload_size);
    return 0;
  }, {}, Options{false, false, 0, true, 4096});
  if (!sender.Start(path, "payload.bin", now, 17)) return 3;
  if (sender.Pump(now) || !received.empty() || deferred.empty()) return 4;
  if (!sender.Pump(now + 5ms) || received.size() != 4 * 4096) return 5;
  if (sender.Pump(now + 10ms) || sender.Snapshot().acknowledged) return 6;
  auto ack = EncodeFileTransferAck({kFileAckMagic, 17, received.size(), source.size(), 0});
  sender.Ack(ack.data(), ack.size(), now + 50ms);
  if (!sender.Pump(now + 55ms) || source != received) return 7;
  ack = EncodeFileTransferAck({kFileAckMagic, 17, received.size(), source.size(), 1});
  sender.Ack(ack.data(), ack.size(), now + 100ms);
  if (sender.Snapshot().status != Status::Completed) return 8;
  return 0;
}
