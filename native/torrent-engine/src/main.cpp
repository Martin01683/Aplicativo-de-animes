// Anisync Desktop BitTorrent streaming & download engine built on libtorrent-rasterbar 2.1.x.
// Exposes a loopback-only (127.0.0.1) token-authenticated HTTP API with byte-range streaming,
// dynamic piece prioritization (2 MiB head + 2 MiB tail + 24 MiB sliding seek window),
// guaranteed ephemeral cache cleanup for playback sessions, and on-demand permanent downloads.
//
// libtorrent keeps one entry per torrent: the stream and the downloads of the same torrent (the
// episode playing and its download, two episodes of a season pack) share it. Each download's file
// is saved in its own folder, and whoever leaves only lets go of the torrent: the stream deletes
// its temporary copy, never a download's file.
//
// Downloads and their seeding outlive the engine: each one is written to ".transfers" in the
// downloads folder (its record as JSON, the torrent's progress as libtorrent resume data), and
// goes on where it was the next time the engine starts.

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <csignal>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <regex>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#ifdef _WIN32
  #ifndef WIN32_LEAN_AND_MEAN
    #define WIN32_LEAN_AND_MEAN
  #endif
  #include <winsock2.h>
  #include <ws2tcpip.h>
  #include <windows.h>
  #include <shellapi.h>
  using socket_t = SOCKET;
  static constexpr socket_t INVALID_SOCK = INVALID_SOCKET;
  static inline void close_socket(socket_t s) { if (s != INVALID_SOCKET) closesocket(s); }
#else
  #include <arpa/inet.h>
  #include <fcntl.h>
  #include <netinet/in.h>
  #include <poll.h>
  #include <sys/file.h>
  #include <sys/socket.h>
  #include <unistd.h>
  using socket_t = int;
  static constexpr socket_t INVALID_SOCK = -1;
  static inline void close_socket(socket_t s) { if (s >= 0) close(s); }
#endif

#include <libtorrent/add_torrent_params.hpp>
#include <libtorrent/alert_types.hpp>
#include <libtorrent/announce_entry.hpp>
#include <libtorrent/download_priority.hpp>
#include <libtorrent/load_torrent.hpp>
#include <libtorrent/magnet_uri.hpp>
#include <libtorrent/read_resume_data.hpp>
#include <libtorrent/session.hpp>
#include <libtorrent/session_params.hpp>
#include <libtorrent/settings_pack.hpp>
#include <libtorrent/torrent_flags.hpp>
#include <libtorrent/torrent_handle.hpp>
#include <libtorrent/torrent_info.hpp>
#include <libtorrent/torrent_status.hpp>
#include <libtorrent/version.hpp>
#include <libtorrent/write_resume_data.hpp>

namespace fs = std::filesystem;

static std::atomic<bool> g_running{true};
static constexpr std::int64_t HEAD_TAIL_PRIORITY_BYTES = 2LL * 1024 * 1024;
static constexpr std::int64_t STREAM_WINDOW_BYTES = 24LL * 1024 * 1024;
static constexpr std::int64_t STREAM_LIMITED_WINDOW_BYTES = 48LL * 1024 * 1024;
static constexpr std::int64_t STATE_SAVE_INTERVAL_MS = 30000;
static constexpr std::int64_t FLUSH_RETRY_MS = 10000;
static constexpr std::int64_t REFUSE_FILES_AFTER_MS = 1500;
static constexpr int MAX_ERROR_RETRIES = 3;

static const std::vector<std::string> FALLBACK_PUBLIC_TRACKERS = {
    "http://nyaa.tracker.wf:7777/announce",
    "udp://open.stealth.si:80/announce",
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://exodus.desync.com:6969/announce",
    "udp://tracker.torrent.eu.org:451/announce",
};

// The request names a download or a stream that is not here: answered with 404.
struct NotFoundError : std::runtime_error {
  using std::runtime_error::runtime_error;
};

static void handle_signal(int) {
  g_running.store(false);
}

static std::int64_t now_ms() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::steady_clock::now().time_since_epoch())
      .count();
}

// Date and time (now_ms only counts from when the computer started).
static std::int64_t epoch_ms() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::system_clock::now().time_since_epoch())
      .count();
}

static std::string json_escape(const std::string& input) {
  std::ostringstream oss;
  for (unsigned char c : input) {
    switch (c) {
      case '"': oss << "\\\""; break;
      case '\\': oss << "\\\\"; break;
      case '\b': oss << "\\b"; break;
      case '\f': oss << "\\f"; break;
      case '\n': oss << "\\n"; break;
      case '\r': oss << "\\r"; break;
      case '\t': oss << "\\t"; break;
      default:
        if (c < 0x20) {
          oss << "\\u" << std::hex << std::setw(4) << std::setfill('0') << static_cast<int>(c);
        } else {
          oss << static_cast<char>(c);
        }
    }
  }
  return oss.str();
}

// Where the key's own value starts. Never the next key's: with "ratioLimit":null,
// "seedTimeMinutes":30, looking for the first number after "ratioLimit" would find 30.
static std::size_t json_value_pos(const std::string& body, const std::string& key) {
  const std::string needle = "\"" + key + "\"";
  for (auto pos = body.find(needle); pos != std::string::npos; pos = body.find(needle, pos + 1)) {
    auto after = body.find_first_not_of(" \t\r\n", pos + needle.size());
    if (after == std::string::npos) return std::string::npos;
    // The same text as a value, and not as a key.
    if (body[after] != ':') continue;
    return body.find_first_not_of(" \t\r\n", after + 1);
  }
  return std::string::npos;
}

static std::string extract_json_string(const std::string& body, const std::string& key) {
  const auto pos = json_value_pos(body, key);
  if (pos == std::string::npos || body[pos] != '"') return "";
  std::string out;
  for (size_t i = pos + 1; i < body.size(); ++i) {
    char c = body[i];
    if (c == '\\' && i + 1 < body.size()) {
      char n = body[++i];
      if (n == 'n') out.push_back('\n');
      else if (n == 'r') out.push_back('\r');
      else if (n == 't') out.push_back('\t');
      else out.push_back(n);
    } else if (c == '"') {
      break;
    } else {
      out.push_back(c);
    }
  }
  return out;
}

static std::optional<std::int64_t> extract_json_int(const std::string& body, const std::string& key) {
  const auto start = json_value_pos(body, key);
  if (start == std::string::npos) return std::nullopt;
  size_t end = start;
  if (body[end] == '-') ++end;
  while (end < body.size() && std::isdigit(static_cast<unsigned char>(body[end]))) ++end;
  try {
    return std::stoll(body.substr(start, end - start));
  } catch (...) {
    return std::nullopt;
  }
}

static std::optional<double> extract_json_double(const std::string& body, const std::string& key) {
  const auto start = json_value_pos(body, key);
  if (start == std::string::npos) return std::nullopt;
  size_t end = start;
  while (end < body.size() &&
         (std::isdigit(static_cast<unsigned char>(body[end])) || body[end] == '.' || body[end] == '-')) {
    ++end;
  }
  try {
    return std::stod(body.substr(start, end - start));
  } catch (...) {
    return std::nullopt;
  }
}

static bool extract_json_bool(const std::string& body, const std::string& key, bool fallback) {
  const auto pos = json_value_pos(body, key);
  if (pos == std::string::npos) return fallback;
  if (body.compare(pos, 4, "true") == 0) return true;
  if (body.compare(pos, 5, "false") == 0) return false;
  return fallback;
}

static std::string sanitize_id(const std::string& raw) {
  std::string out;
  for (char c : raw) {
    if (std::isalnum(static_cast<unsigned char>(c)) || c == '-' || c == '_') {
      out.push_back(c);
    }
  }
  if (out.empty()) out = "session-" + std::to_string(now_ms());
  return out;
}

static std::string to_lower(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return s;
}

static std::string file_extension(const std::string& p) {
  const auto dot = p.find_last_of("./\\");
  if (dot == std::string::npos || p[dot] != '.') return "";
  return to_lower(p.substr(dot + 1));
}

static std::string base_name(const std::string& p) {
  const auto slash = p.find_last_of("/\\");
  return slash == std::string::npos ? p : p.substr(slash + 1);
}

static bool is_video_filename(const std::string& p) {
  const std::string ext = file_extension(p);
  return ext == "mkv" || ext == "mp4" || ext == "m4v" || ext == "webm" || ext == "avi" || ext == "ts" || ext == "m2ts";
}

// Which episode a download wants; 0 when not known.
struct WantedEpisode {
  int season = 0;
  int episode = 0;
  int absolute = 0;
};

// The episode's file inside the torrent (a season pack has them all), else the biggest video.
// The same rule as chooseTargetFileIndex in TorrentEnginePlugin.java.
static int choose_episode_file(const lt::file_storage& files, const WantedEpisode& wanted) {
  static const std::regex by_season(R"(S(\d{1,2})\s*E(\d{1,4}))", std::regex::icase);
  static const std::regex by_number(R"((?:^|[\s._-])(?:-\s*|Ep?\.?\s*)(\d{1,4})(?:v\d)?(?=[\s._\[(]|$))", std::regex::icase);
  int best = 0;
  std::int64_t best_score = 0;
  bool found = false;
  for (int i = 0; i < files.num_files(); ++i) {
    const std::string path = files.file_path(lt::file_index_t{i});
    if (!is_video_filename(path)) continue;
    std::int64_t score = files.file_size(lt::file_index_t{i}) / (1024 * 1024);
    const std::string lower = to_lower(path);
    if (lower.find("ncop") != std::string::npos || lower.find("nced") != std::string::npos ||
        lower.find("extras/") != std::string::npos || lower.find("extras\\") != std::string::npos) {
      score -= 1000000;
    }
    if (wanted.episode > 0 || wanted.absolute > 0) {
      const std::string name = base_name(path);
      std::smatch m;
      int season = 0;
      int number = 0;
      if (std::regex_search(name, m, by_season)) {
        season = std::stoi(m[1].str());
        number = std::stoi(m[2].str());
      } else if (std::regex_search(name, m, by_number)) {
        number = std::stoi(m[1].str());
      }
      if (number > 0 && (number == wanted.episode || number == wanted.absolute)) score += 100000000;
      if (season > 0 && wanted.season > 0) score += season == wanted.season ? 10000000 : -20000000;
    }
    if (!found || score > best_score) {
      found = true;
      best_score = score;
      best = i;
    }
  }
  return best;
}

// Whether whoever made this request closed the connection: they send nothing after the request.
static bool client_left(socket_t s) {
#ifdef _WIN32
  fd_set readable;
  FD_ZERO(&readable);
  FD_SET(s, &readable);
  timeval now{0, 0};
  if (select(0, &readable, nullptr, nullptr, &now) <= 0) return false;
#else
  pollfd p{s, POLLIN, 0};
  if (poll(&p, 1, 0) <= 0) return false;
#endif
  char byte;
  return recv(s, &byte, 1, MSG_PEEK) <= 0;
}

// A piece asked of libtorrent, which gives it even while it is still on its way to the disk.
struct PieceRead {
  bool finished = false;
  boost::shared_array<char> data;
  // 0 when it could not be read.
  int size = 0;
  std::string error;
};

struct StreamSession {
  std::string session_id;
  fs::path cache_dir;
  lt::torrent_handle handle;
  std::optional<int> file_index_hint;
  WantedEpisode wanted;
  std::atomic<int> selected_file_index{0};
  std::int64_t file_offset = 0;
  std::int64_t file_size = 0;
  std::string file_rel_path;
  int piece_length = 0;
  std::atomic<std::int64_t> last_activity_ms{0};
  std::atomic<bool> closed{false};
  // Where each open connection is reading (the player, its subtitles, a seek), by its number.
  std::mutex readers_mu;
  std::map<int, std::int64_t> readers;
  int next_reader = 0;
};

struct PermanentDownload {
  std::string id;
  // This download's own folder, where its file is saved.
  fs::path save_dir;
  // Where libtorrent keeps the torrent: save_dir, or the folder of whoever added it first (the stream,
  // another episode of the season pack).
  fs::path storage_dir;
  // When to try again to move its file into save_dir (Windows refuses while the file is open).
  std::int64_t claim_retry_ms = 0;
  // Its file was already there when it joined the torrent, which does not know it yet.
  bool check_file = false;
  lt::torrent_handle handle;
  // The torrent and how to get it again, for when it is not in the session.
  lt::sha1_hash torrent;
  std::string magnet_uri;
  std::string name;
  // The file asked for, or -1: then the episode's file is chosen once the metadata arrives.
  int file_index_hint = -1;
  WantedEpisode wanted;
  int selected_file_index = 0;
  // Extensions that make the torrent be refused, as ",exe,scr,".
  std::string blocked_extensions;
  bool seeding_enabled = false;
  double ratio_limit = 0.0;
  int seed_time_minutes = 0;
  // Dates, in milliseconds since 1970.
  std::int64_t added_at = 0;
  std::int64_t completed_at = 0;
  // Asked by the person.
  bool paused = false;
  bool complete = false;
  // Its last pieces arrive before they are written: whoever opened the file then would find holes.
  bool on_disk = false;
  std::int64_t flush_asked_ms = 0;
  // It left the session: complete and no longer seeding, or refused.
  bool finished_and_removed = false;
  // Why it no longer seeds: "disabled", "ratio", "time" or "manual".
  std::string stop_reason;
  std::string error_code;
  std::string error_message;
  std::string final_file_path;
  // The last known numbers, still shown after the torrent leaves the session.
  std::int64_t total_bytes = 0;
  std::int64_t done_bytes = 0;
  std::int64_t uploaded_bytes = 0;
  std::int64_t downloaded_bytes = 0;
  std::int64_t seeding_seconds = 0;
};

// What the person set for every torrent. 0 = no limit.
struct EngineLimits {
  int download_rate = 0;
  int upload_rate = 0;
  int connections = 160;
  int connections_per_torrent = 0;
  int active_downloads = 6;
  int active_seeds = 8;
  std::string stream_buffer_mode = "full";
};

static fs::path utf8_path(const std::string& s) { return fs::u8path(s); }

static bool same_path(const fs::path& a, const fs::path& b) {
  return !a.empty() && !b.empty() && a.lexically_normal() == b.lexically_normal();
}

// Whether path is folder or is inside it.
static bool is_inside(const fs::path& path, const fs::path& folder) {
  if (path.empty() || folder.empty()) return false;
  const fs::path rel = path.lexically_normal().lexically_relative(folder.lexically_normal());
  return !rel.empty() && rel.native().rfind(fs::path("..").native(), 0) != 0;
}

static std::string save_path_of(const lt::torrent_handle& h) {
  if (!h.is_valid()) return {};
  try {
    return h.status(lt::torrent_handle::query_save_path).save_path;
  } catch (...) {
    return {};
  }
}

// Original file layout across libtorrent 2.0 (orig_files) and 2.1+ (layout).
static const lt::file_storage& torrent_layout(const lt::torrent_info& ti) {
#if LIBTORRENT_VERSION_NUM >= 20100
  return ti.layout();
#else
  return ti.orig_files();
#endif
}

// Where the file is now: in the torrent's folder, or wherever it was renamed to.
static fs::path current_file_path(const lt::torrent_handle& h, const lt::torrent_info& ti, int index) {
#if LIBTORRENT_VERSION_NUM >= 20100
  return utf8_path(h.get_renamed_files().file_path(ti.layout(), lt::file_index_t{index}, save_path_of(h)));
#else
  return utf8_path(ti.files().file_path(lt::file_index_t{index}, save_path_of(h)));
#endif
}

static bool file_has_absolute_path(const lt::torrent_handle& h, const lt::torrent_info& ti, lt::file_index_t index) {
#if LIBTORRENT_VERSION_NUM >= 20100
  return h.get_renamed_files().file_absolute_path(ti.layout(), index);
#else
  (void)h;
  return ti.files().file_absolute_path(index);
#endif
}

// Two engines on the same downloads folder would write over each other's files. While the app
// restarts, the new engine starts before the old one has finished saving: it waits for it here.
// The system releases the lock by itself when an engine ends, however it ends.
class DownloadsFolderLock {
 public:
  bool acquire(const fs::path& folder, int wait_sec) {
    std::error_code ec;
    fs::create_directories(folder, ec);
    const fs::path file = folder / ".engine.lock";
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(wait_sec);
    while (!try_acquire(file)) {
      if (std::chrono::steady_clock::now() >= deadline) return false;
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    return true;
  }

 private:
#ifdef _WIN32
  HANDLE handle_ = INVALID_HANDLE_VALUE;
  bool try_acquire(const fs::path& file) {
    handle_ = CreateFileW(file.c_str(), GENERIC_WRITE, 0, nullptr, OPEN_ALWAYS,
                          FILE_ATTRIBUTE_HIDDEN | FILE_FLAG_DELETE_ON_CLOSE, nullptr);
    return handle_ != INVALID_HANDLE_VALUE;
  }
#else
  int fd_ = -1;
  bool try_acquire(const fs::path& file) {
    if (fd_ < 0) fd_ = open(file.c_str(), O_CREAT | O_RDWR | O_CLOEXEC, 0600);
    return fd_ >= 0 && flock(fd_, LOCK_EX | LOCK_NB) == 0;
  }
#endif
};

class TorrentEngineApp {
 public:
  // With discovery off (the tests), it only talks to the peers a magnet names, on this computer.
  TorrentEngineApp(fs::path stream_root, fs::path downloads_root, int idle_timeout_sec, bool discovery)
      : stream_root_(std::move(stream_root)),
        downloads_root_(std::move(downloads_root)),
        transfers_dir_(downloads_root_ / ".transfers"),
        idle_timeout_ms_(static_cast<std::int64_t>(std::max(15, idle_timeout_sec)) * 1000LL),
        discovery_(discovery) {
    fs::create_directories(stream_root_);
    fs::create_directories(downloads_root_);
    fs::create_directories(transfers_dir_);
    sweep_stream_root();

    lt::settings_pack sp;
    sp.set_int(lt::settings_pack::alert_mask,
               lt::alert_category::status | lt::alert_category::piece_progress |
                   lt::alert_category::storage | lt::alert_category::error);
    sp.set_bool(lt::settings_pack::enable_dht, discovery);
    sp.set_bool(lt::settings_pack::enable_lsd, discovery);
    sp.set_bool(lt::settings_pack::enable_upnp, discovery);
    sp.set_bool(lt::settings_pack::enable_natpmp, discovery);
    sp.set_bool(lt::settings_pack::announce_to_all_trackers, true);
    sp.set_bool(lt::settings_pack::announce_to_all_tiers, true);
    if (!discovery) sp.set_str(lt::settings_pack::listen_interfaces, "127.0.0.1:0");
    fill_limits(sp, limits_);
    sp.set_int(lt::settings_pack::request_timeout, 10);
    // An episode often has few peers: reconnect promptly if a peer drops.
    sp.set_int(lt::settings_pack::min_reconnect_time, 5);
    sp.set_str(lt::settings_pack::dht_bootstrap_nodes,
               "router.bittorrent.com:6881,dht.transmissionbt.com:6881,dht.libtorrent.org:25401,dht.aelitis.com:6881");

    session_ = std::make_unique<lt::session>(sp);
    {
      std::lock_guard<std::mutex> lock(mu_);
      restore_transfers_locked();
    }
    alert_thread_ = std::thread([this]() { alert_loop(); });
  }

  ~TorrentEngineApp() {
    stop_all_streams();
    g_running.store(false);
    piece_cv_.notify_all();
    if (alert_thread_.joinable()) {
      alert_thread_.join();
    }
    {
      std::lock_guard<std::mutex> lock(mu_);
      save_all_locked(true);
    }
    // Waits for what libtorrent still has to write to disk.
    session_.reset();
    pending_deletions_.erase(std::remove_if(pending_deletions_.begin(), pending_deletions_.end(),
                                            [](const PendingDeletion& pending) {
                                              std::error_code ec;
                                              fs::remove_all(pending.path, ec);
                                              return !fs::exists(pending.path, ec);
                                            }),
                             pending_deletions_.end());
    save_deletions_locked();
    sweep_stream_root();
  }

  EngineLimits get_limits() {
    std::lock_guard<std::mutex> lock(mu_);
    return limits_;
  }

  void set_limits(const EngineLimits& limits) {
    lt::settings_pack sp;
    fill_limits(sp, limits);
    session_->apply_settings(sp);
    std::lock_guard<std::mutex> lock(mu_);
    limits_ = limits;
    sync_stream_connection_policy_locked();
    for (const auto& h : session_->get_torrents()) apply_connection_limit(h);
    if (active_stream_ && !active_stream_->closed.load() && active_stream_->file_size > 0) {
      prioritize_windows_locked(active_stream_);
    }
  }

  // Every download the engine knows, and what the session is doing as a whole.
  std::string list_transfers() {
    std::lock_guard<std::mutex> lock(mu_);
    std::int64_t down = 0;
    std::int64_t up = 0;
    int peers = 0;
    std::ostringstream items;
    bool first = true;
    for (auto& [id, dl] : downloads_) {
      if (!first) items << ",";
      first = false;
      items << serialize_transfer_locked(*dl);
    }
    for (const auto& h : session_->get_torrents()) {
      const auto st = h.status(lt::status_flags_t{});
      down += st.download_payload_rate;
      up += st.upload_payload_rate;
      peers += st.num_peers;
    }
    // Downloads whose folder goes when nothing reads it anymore.
    std::ostringstream being_deleted;
    for (const auto& pending : pending_deletions_) {
      if (!is_inside(pending.path, downloads_root_)) continue;
      if (being_deleted.tellp() > 0) being_deleted << ",";
      being_deleted << "\"" << json_escape(pending.path.filename().u8string()) << "\"";
    }
    std::ostringstream oss;
    oss << "{\"listenPort\":" << session_->listen_port() << ",\"downloadRateBytesPerSec\":" << down
        << ",\"uploadRateBytesPerSec\":" << up << ",\"numPeers\":" << peers << ",\"limits\":{"
        << "\"downloadRateLimit\":" << limits_.download_rate << ",\"uploadRateLimit\":" << limits_.upload_rate
        << ",\"maxConnections\":" << limits_.connections
        << ",\"maxConnectionsPerTorrent\":" << limits_.connections_per_torrent
        << ",\"maxActiveDownloads\":" << limits_.active_downloads
        << ",\"maxActiveSeeds\":" << limits_.active_seeds
        << ",\"streamBufferMode\":\"" << json_escape(limits_.stream_buffer_mode)
        << "\"},\"beingDeleted\":[" << being_deleted.str()
        << "],\"transfers\":[" << items.str() << "]}";
    return oss.str();
  }

  void sweep_stream_root() {
    std::error_code ec;
    if (!fs::exists(stream_root_, ec)) return;
    for (const auto& entry : fs::directory_iterator(stream_root_, ec)) {
      fs::remove_all(entry.path(), ec);
    }
  }

  enum class StreamRangeResult { served, not_found, not_ready, range_not_satisfiable };

  std::string start_stream(const std::string& magnet_uri,
                           const std::string& torrent_file,
                           std::optional<int> file_index_hint,
                           const WantedEpisode& wanted = {}) {
    stop_all_streams();

    auto sid = "st-" + std::to_string(now_ms());
    fs::path dir = stream_root_ / sid;
    fs::create_directories(dir);

    lt::add_torrent_params atp;
    try {
      atp = torrent_params_from(magnet_uri, torrent_file);
    } catch (...) {
      std::error_code ec;
      fs::remove_all(dir, ec);
      throw;
    }
    const lt::sha1_hash hash = atp.info_hashes.get_best();
    atp.save_path = dir.u8string();
    atp.storage_mode = lt::storage_mode_sparse;
    // Someone is waiting to watch it: it does not queue behind the downloads.
    atp.flags &= ~(lt::torrent_flags::auto_managed | lt::torrent_flags::paused);
    if (limits_.connections_per_torrent > 0) atp.max_connections = limits_.connections_per_torrent;

    auto sess = std::make_shared<StreamSession>();
    sess->session_id = sid;
    sess->cache_dir = dir;
    sess->file_index_hint = file_index_hint;
    sess->wanted = wanted;
    sess->last_activity_ms.store(now_ms());

    lt::torrent_handle h;
    {
      std::unique_lock<std::mutex> lock(mu_);
      // Wait if libtorrent is still asynchronously removing a previously released handle for this hash.
      wait_for_unowned_torrent_removal_unlocked(lock, hash);
      // A live download of the same torrent (this episode, or another of its season pack) may own it:
      // libtorrent keeps one entry per torrent, so the stream joins it and leaves it to the download.
      h = find_owned_torrent_locked(hash);
      if (!h.is_valid()) {
        h = session_->add_torrent(std::move(atp));
        attach_fallback_trackers(h);
      }
      sess->handle = h;
      active_stream_ = sess;
      sync_stream_connection_policy_locked();
      // Its download may be paused or waiting in the queue.
      apply_run_state_locked(h);
    }

    // Wait up to 20s for metadata
    bool has_metadata = false;
    const auto deadline = now_ms() + 20000;
    while (g_running.load() && !sess->closed.load() && now_ms() < deadline) {
      if (!h.is_valid()) break;
      try {
        if (h.status(lt::status_flags_t{}).has_metadata) {
          has_metadata = true;
          break;
        }
      } catch (const lt::system_error&) {
        break;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(10));
    }

    if (sess->closed.load() || !h.is_valid()) {
      std::ostringstream oss;
      oss << "{\"sessionId\":\"" << sid << "\",\"state\":\"stopped\",\"files\":[]}";
      return oss.str();
    }

    if (!has_metadata) {
      // Still return session so client can poll status while metadata resolves
      std::ostringstream oss;
      oss << "{\"sessionId\":\"" << sid << "\",\"state\":\"fetching-metadata\",\"files\":[]}";
      return oss.str();
    }

    configure_stream_target_file(sess, file_index_hint);
    return serialize_stream_status(sess);
  }

  std::string select_stream_file(const std::string& sid, int file_index) {
    std::shared_ptr<StreamSession> sess;
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (!active_stream_ || active_stream_->session_id != sid || active_stream_->closed.load()) {
        throw NotFoundError("Sessão de streaming não encontrada.");
      }
      sess = active_stream_;
    }
    configure_stream_target_file(sess, file_index);
    return serialize_stream_status(sess);
  }

  std::string get_stream_status(const std::string& sid) {
    std::shared_ptr<StreamSession> sess;
    bool needs_config = false;
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (!active_stream_ || active_stream_->session_id != sid || active_stream_->closed.load()) {
        throw NotFoundError("Sessão de streaming não encontrada.");
      }
      sess = active_stream_;
      needs_config = sess->file_size == 0;
    }
    sess->last_activity_ms.store(now_ms());
    if (needs_config && sess->handle.is_valid()) {
      try {
        if (sess->handle.status(lt::status_flags_t{}).has_metadata) {
          configure_stream_target_file(sess, std::nullopt);
        }
      } catch (const lt::system_error&) {
        throw NotFoundError("Sessão de streaming encerrada.");
      }
    }
    return serialize_stream_status(sess);
  }

  void heartbeat_stream(const std::string& sid) {
    std::lock_guard<std::mutex> lock(mu_);
    if (active_stream_ && active_stream_->session_id == sid) {
      active_stream_->last_activity_ms.store(now_ms());
    }
  }

  void stop_stream(const std::string& sid) {
    std::shared_ptr<StreamSession> to_remove;
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (active_stream_ && active_stream_->session_id == sid) {
        to_remove = active_stream_;
        active_stream_.reset();
        sync_stream_connection_policy_locked();
      }
    }
    destroy_stream_session(to_remove);
  }

  void stop_all_streams() {
    std::shared_ptr<StreamSession> to_remove;
    {
      std::lock_guard<std::mutex> lock(mu_);
      to_remove = active_stream_;
      active_stream_.reset();
      sync_stream_connection_policy_locked();
    }
    destroy_stream_session(to_remove);
  }

  StreamRangeResult serve_stream_range(const std::string& sid,
                                       std::int64_t req_start,
                                       std::optional<std::int64_t> req_end,
                                       bool head_only,
                                       socket_t client_sock) {
    std::shared_ptr<StreamSession> sess;
    int file_index = 0;
    std::int64_t file_offset = 0;
    std::int64_t total = 0;
    std::string file_rel_path;
    int piece_length = 0;
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (!active_stream_ || active_stream_->session_id != sid || active_stream_->closed.load()) {
        return StreamRangeResult::not_found;
      }
      sess = active_stream_;
      file_index = sess->selected_file_index.load();
      file_offset = sess->file_offset;
      total = sess->file_size;
      file_rel_path = sess->file_rel_path;
      piece_length = sess->piece_length;
    }

    if (total <= 0) {
      // Wait briefly if metadata is still resolving instead of failing immediately with 404.
      const auto meta_deadline = now_ms() + 15000;
      while (g_running.load() && !sess->closed.load() && sess->handle.is_valid() && !client_left(client_sock) &&
             now_ms() < meta_deadline) {
        bool ready = false;
        try {
          ready = sess->handle.status(lt::status_flags_t{}).has_metadata;
        } catch (const lt::system_error&) {
          break;
        }
        if (ready) {
          configure_stream_target_file(sess, std::nullopt);
          std::lock_guard<std::mutex> lock(mu_);
          file_index = sess->selected_file_index.load();
          file_offset = sess->file_offset;
          total = sess->file_size;
          file_rel_path = sess->file_rel_path;
          piece_length = sess->piece_length;
          if (total > 0 && piece_length > 0) break;
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(50));
      }
    }
    if (total <= 0 || piece_length <= 0) {
      return sess->closed.load() ? StreamRangeResult::not_found : StreamRangeResult::not_ready;
    }

    std::int64_t start = std::max<std::int64_t>(0, req_start);
    std::int64_t end = req_end.has_value() ? std::min<std::int64_t>(total - 1, *req_end) : (total - 1);
    if (start >= total || end < start) {
      std::ostringstream hdr;
      hdr << "HTTP/1.1 416 Range Not Satisfiable\r\n"
          << "Content-Range: bytes */" << total << "\r\n"
          << "Content-Length: 0\r\n"
          << "Connection: close\r\n\r\n";
      std::string hdr_str = hdr.str();
      send(client_sock, hdr_str.data(), static_cast<int>(hdr_str.size()), 0);
      return StreamRangeResult::range_not_satisfiable;
    }

    const std::int64_t content_len = end - start + 1;
    std::string ctype = file_rel_path.size() >= 4 &&
                                file_rel_path.substr(file_rel_path.size() - 4) == ".mp4"
                            ? "video/mp4"
                            : "video/x-matroska";

    std::ostringstream hdr;
    hdr << "HTTP/1.1 206 Partial Content\r\n"
        << "Content-Type: " << ctype << "\r\n"
        << "Accept-Ranges: bytes\r\n"
        << "Content-Range: bytes " << start << "-" << end << "/" << total << "\r\n"
        << "Content-Length: " << content_len << "\r\n"
        << "Connection: close\r\n\r\n";
    std::string hdr_str = hdr.str();
    send(client_sock, hdr_str.data(), static_cast<int>(hdr_str.size()), 0);
    if (head_only) return StreamRangeResult::served;

    std::int64_t cursor = start;
    std::int64_t prioritized = start;
    int reader = 0;
    {
      std::lock_guard<std::mutex> lock(sess->readers_mu);
      reader = sess->next_reader++;
      sess->readers[reader] = start;
    }
    prioritize_windows(sess);

    // Until the last byte, or until the stream or whoever reads it ends.
    while (cursor <= end && sess->selected_file_index.load() == file_index && !sess->closed.load()) {
      sess->last_activity_ms.store(now_ms());
      // The window goes along with the reader.
      if (cursor - prioritized >= 4LL * 1024 * 1024) {
        prioritized = cursor;
        {
          std::lock_guard<std::mutex> lock(sess->readers_mu);
          sess->readers[reader] = cursor;
        }
        prioritize_windows(sess);
      }

      const std::int64_t at = file_offset + cursor;
      const int piece_idx = static_cast<int>(at / piece_length);
      const std::int64_t piece_from = at % piece_length;
      const auto piece = read_piece(sess, piece_idx, file_index, client_sock);
      if (piece) {
        const std::int64_t count = std::min<std::int64_t>(piece->size - piece_from, end - cursor + 1);
        if (count <= 0) {
          std::cerr << "[serve_stream_range] empty slice sid=" << sid << " piece=" << piece_idx
                    << " piece_size=" << piece->size << " piece_from=" << piece_from << "\n";
          break;
        }
        if (!send_all(client_sock, piece->data.get() + piece_from, count)) break;
        cursor += count;
        continue;
      }
      // Fallback: if libtorrent already has the piece verified on disk (e.g., boundary piece with
      // sibling file refused), read the bytes belonging to our selected file directly from disk.
      const std::int64_t want = std::min<std::int64_t>(piece_length - piece_from, end - cursor + 1);
      std::vector<char> disk_buf;
      if (!sess->closed.load() && !client_left(client_sock) &&
          read_file_bytes_from_disk(sess, file_index, piece_idx, cursor, want, disk_buf)) {
        if (!send_all(client_sock, disk_buf.data(), static_cast<std::int64_t>(disk_buf.size()))) break;
        cursor += static_cast<std::int64_t>(disk_buf.size());
        continue;
      }
      if (!sess->closed.load() && !client_left(client_sock)) {
        std::cerr << "[serve_stream_range] aborted sid=" << sid << " at=" << cursor << "/" << end
                  << " piece=" << piece_idx << "\n";
      }
      break;
    }

    bool others = false;
    {
      std::lock_guard<std::mutex> lock(sess->readers_mu);
      sess->readers.erase(reader);
      others = !sess->readers.empty();
    }
    // What only this one wanted no longer comes before what the others wait for.
    if (others) prioritize_windows(sess);
    return StreamRangeResult::served;
  }

  std::string start_permanent_download(const std::string& id_raw,
                                       const std::string& magnet_uri,
                                       const std::string& torrent_file,
                                       std::optional<int> file_index_hint,
                                       const WantedEpisode& wanted,
                                       const std::string& blocked_extensions,
                                       bool seeding_enabled,
                                       double ratio_limit,
                                       int seed_time_minutes) {
    const std::string id = sanitize_id(id_raw);
    fs::path dir = downloads_root_ / id;

    lt::add_torrent_params atp = torrent_params_from(magnet_uri, torrent_file);
    fs::create_directories(dir);
    atp.save_path = dir.u8string();

    auto dl = std::make_shared<PermanentDownload>();
    dl->id = id;
    dl->save_dir = dir;
    dl->storage_dir = dir;
    dl->torrent = atp.info_hashes.get_best();
    dl->magnet_uri = magnet_uri;
    dl->name = atp.name;
    dl->file_index_hint = file_index_hint.value_or(-1);
    dl->wanted = wanted;
    dl->blocked_extensions = blocked_extensions;
    dl->seeding_enabled = seeding_enabled;
    dl->ratio_limit = ratio_limit;
    dl->seed_time_minutes = seed_time_minutes;
    dl->added_at = epoch_ms();

    {
      // Under the lock: a stream starting or ending now must see this download.
      std::unique_lock<std::mutex> lock(mu_);
      auto previous = downloads_.find(id);
      if (previous != downloads_.end()) {
        // Asked for again: the new one takes its place, and the old one lets go of its torrent.
        auto old = previous->second;
        downloads_.erase(previous);
        if (!old->finished_and_removed) {
          old->finished_and_removed = true;
          if (old->torrent != dl->torrent) release_torrent_locked(old->handle);
        }
      }
      wait_for_unowned_torrent_removal_unlocked(lock, dl->torrent);
      keep_folder_locked(dir);
      add_to_session_locked(*dl, std::move(atp));
      downloads_[id] = dl;
      apply_run_state_locked(dl->handle);
      save_transfer_locked(*dl);
    }

    return "{\"started\":true,\"id\":\"" + json_escape(id) + "\"}";
  }

  std::string get_download_status(const std::string& id) {
    std::lock_guard<std::mutex> lock(mu_);
    return serialize_transfer_locked(*find_download_locked(id));
  }

  // Stops transferring, for as long as the person wants: it goes on with resume_download.
  std::string pause_download(const std::string& id) {
    std::lock_guard<std::mutex> lock(mu_);
    auto dl = find_download_locked(id);
    if (!dl->finished_and_removed && !dl->paused) {
      dl->paused = true;
      apply_wanted_files_locked(dl->handle);
      apply_run_state_locked(dl->handle);
      save_transfer_locked(*dl);
    }
    return serialize_transfer_locked(*dl);
  }

  // Goes on with a paused download or seeding, or seeds again a download that had stopped.
  std::string resume_download(const std::string& id) {
    std::unique_lock<std::mutex> lock(mu_);
    auto dl = find_download_locked(id);
    if (!dl->finished_and_removed) {
      dl->paused = false;
      if (dl->handle.is_valid()) dl->handle.clear_error();
      apply_wanted_files_locked(dl->handle);
      apply_run_state_locked(dl->handle);
      save_transfer_locked(*dl);
      return serialize_transfer_locked(*dl);
    }
    std::error_code ec;
    if (!dl->complete || !fs::exists(utf8_path(dl->final_file_path), ec)) {
      throw std::runtime_error("O arquivo deste torrent não está mais no disco.");
    }
    // A goal already reached would stop it again right away.
    const double ratio = ratio_of(*dl);
    if (dl->ratio_limit > 0.0 && ratio >= dl->ratio_limit) dl->ratio_limit = 0.0;
    if (dl->seed_time_minutes > 0 && dl->seeding_seconds >= dl->seed_time_minutes * 60LL) dl->seed_time_minutes = 0;
    dl->seeding_enabled = true;
    dl->paused = false;
    dl->stop_reason.clear();
    wait_for_unowned_torrent_removal_unlocked(lock, dl->torrent);
    const bool joins = find_owned_torrent_locked(dl->torrent).is_valid();
    if (!add_saved_torrent_locked(*dl)) {
      throw std::runtime_error("Não há mais dados deste torrent para voltar a semear.");
    }
    if (joins) {
      if (auto ti = dl->handle.torrent_file()) claim_download_file_locked(*dl, *ti);
      dl->check_file = true;
    }
    dl->finished_and_removed = false;
    apply_wanted_files_locked(dl->handle);
    apply_run_state_locked(dl->handle);
    save_transfer_locked(*dl);
    return serialize_transfer_locked(*dl);
  }

  // What becomes of the folder of a cancelled download: the engine did not know it, deletes it now, or
  // deletes it when the others that use its torrent leave.
  enum class Deletion { not_mine, now, with_torrent };

  Deletion cancel_download(const std::string& id, bool delete_files) {
    std::lock_guard<std::mutex> lock(mu_);
    auto it = downloads_.find(id);
    if (it == downloads_.end()) return Deletion::not_mine;
    std::shared_ptr<PermanentDownload> dl = it->second;
    downloads_.erase(it);
    const bool was_in_session = !dl->finished_and_removed;
    dl->finished_and_removed = true;
    forget_transfer_locked(*dl);
    // Never with libtorrent's delete_files: it would also delete the files of the others that
    // share the torrent (another episode of the season pack, the episode playing).
    const Release release = was_in_session ? release_torrent_locked(dl->handle) : Release::remove;
    if (delete_files) {
      // Only this download's folder: the files of the others that share its torrent are in theirs.
      // While the torrent stays, libtorrent may still read the pieces this file shares with its
      // neighbours: the folder goes when the torrent leaves the session.
      delete_when_torrent_leaves_locked(dl->torrent, dl->save_dir, release != Release::keep);
    }
    return release == Release::keep ? Deletion::with_torrent : Deletion::now;
  }

  // Ends the seeding of a complete download; its file stays. One that is not complete is only
  // paused: letting go of it here would pass half a video off as downloaded.
  std::string stop_seeding(const std::string& id) {
    std::lock_guard<std::mutex> lock(mu_);
    auto dl = find_download_locked(id);
    if (!dl->finished_and_removed) {
      serialize_transfer_locked(*dl);
      if (dl->complete) {
        finish_download_locked(*dl, "manual");
      } else {
        dl->paused = true;
        apply_wanted_files_locked(dl->handle);
        apply_run_state_locked(dl->handle);
        save_transfer_locked(*dl);
      }
    }
    return serialize_transfer_locked(*dl);
  }

 private:
  enum class Release { keep, remove };

  struct DownloadProgress {
    std::int64_t done = 0;
    std::int64_t total = 0;
    double percent = 0.0;
    // All of it came, and its file is in its folder.
    bool arrived = false;
    // And it is written.
    bool complete = false;
  };

  struct PendingDeletion {
    lt::sha1_hash torrent;
    fs::path path;
    // 0 while the torrent is in the session; then when to try, and when to give up.
    std::int64_t due_ms = 0;
    std::int64_t give_up_ms = 0;
  };

  static void fill_limits(lt::settings_pack& sp, const EngineLimits& limits) {
    // In libtorrent 0 is no limit for the speeds, and -1 for the queue.
    sp.set_int(lt::settings_pack::download_rate_limit, std::max(0, limits.download_rate));
    sp.set_int(lt::settings_pack::upload_rate_limit, std::max(0, limits.upload_rate));
    sp.set_int(lt::settings_pack::connections_limit, limits.connections > 0 ? std::max(2, limits.connections) : 1000);
    sp.set_int(lt::settings_pack::active_downloads, limits.active_downloads > 0 ? limits.active_downloads : -1);
    sp.set_int(lt::settings_pack::active_seeds, limits.active_seeds > 0 ? limits.active_seeds : -1);
  }

  void apply_connection_limit(const lt::torrent_handle& h) const {
    // -1 is no limit; libtorrent needs at least two.
    if (h.is_valid()) h.set_max_connections(limits_.connections_per_torrent > 0 ? std::max(2, limits_.connections_per_torrent) : -1);
  }

  // While streaming in limited-window mode, keep seeders connected in partial-seed ("finished")
  // state so sliding the window or seeking resumes immediately without reconnecting; outside that
  // mode, restore libtorrent's default so finished permanent downloads drop redundant connections.
  // Under mu_.
  void sync_stream_connection_policy_locked() {
    const bool keep_warm =
        active_stream_ && !active_stream_->closed.load() && limits_.stream_buffer_mode == "window";
    if (keep_warm == keep_stream_connections_warm_) return;
    keep_stream_connections_warm_ = keep_warm;
    lt::settings_pack sp;
    sp.set_bool(lt::settings_pack::close_redundant_connections, !keep_warm);
    session_->apply_settings(sp);
  }

  static lt::add_torrent_params torrent_params_from(const std::string& magnet_uri, const std::string& torrent_file) {
    if (!torrent_file.empty()) return lt::load_torrent_file(torrent_file);
    lt::error_code ec;
    lt::add_torrent_params atp = lt::parse_magnet_uri(magnet_uri, ec);
    if (ec) throw std::runtime_error("Magnet URI inválido: " + ec.message());
    return atp;
  }

  static std::string to_hex(const lt::sha1_hash& hash) {
    std::ostringstream oss;
    oss << hash;
    return oss.str();
  }

  static bool replace_file(const fs::path& target, const char* data, std::size_t size) {
    fs::path tmp = target;
    tmp += ".tmp";
    {
      std::ofstream out(tmp, std::ios::binary | std::ios::trunc);
      if (!out.write(data, static_cast<std::streamsize>(size))) return false;
    }
    std::error_code ec;
    fs::rename(tmp, target, ec);
    return !ec;
  }

  static std::string read_file(const fs::path& path) {
    std::ifstream in(path, std::ios::binary);
    return std::string(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
  }

  fs::path record_path(const std::string& id) const { return transfers_dir_ / (id + ".json"); }
  fs::path resume_path(const lt::sha1_hash& torrent) const { return transfers_dir_ / (to_hex(torrent) + ".resume"); }

  std::shared_ptr<PermanentDownload> find_download_locked(const std::string& id) const {
    auto it = downloads_.find(id);
    if (it == downloads_.end()) throw NotFoundError("Download não encontrado.");
    return it->second;
  }

  static double ratio_of(const PermanentDownload& dl) {
    // Data that was already on disk was never downloaded: its size is what the ratio is about.
    const std::int64_t base = std::max(dl.downloaded_bytes, dl.done_bytes);
    return base > 0 ? static_cast<double>(dl.uploaded_bytes) / static_cast<double>(base) : 0.0;
  }

  // Written next to the target and renamed over it, so a crash never leaves half a record. Under mu_.
  void save_transfer_locked(const PermanentDownload& dl) {
    std::ostringstream oss;
    const auto relative = [&](const std::string& path) {
      // Relative to the downloads folder, which may be moved.
      const fs::path p = utf8_path(path);
      return is_inside(p, downloads_root_) ? p.lexically_normal().lexically_relative(downloads_root_.lexically_normal()).u8string() : path;
    };
    oss << std::boolalpha << "{\"id\":\"" << json_escape(dl.id) << "\",\"torrent\":\"" << to_hex(dl.torrent)
        << "\",\"name\":\"" << json_escape(dl.name) << "\",\"magnetUri\":\"" << json_escape(dl.magnet_uri)
        << "\",\"storageDir\":\"" << json_escape(relative(dl.storage_dir.u8string())) << "\",\"file\":\""
        << json_escape(dl.final_file_path.empty() ? "" : relative(dl.final_file_path)) << "\",\"fileIndexHint\":"
        << dl.file_index_hint << ",\"fileIndex\":" << dl.selected_file_index << ",\"seasonNumber\":" << dl.wanted.season
        << ",\"episodeNumber\":" << dl.wanted.episode << ",\"absoluteNumber\":" << dl.wanted.absolute
        << ",\"blockedExtensions\":\"" << json_escape(dl.blocked_extensions) << "\",\"seedingEnabled\":" << dl.seeding_enabled
        << ",\"ratioLimit\":" << dl.ratio_limit << ",\"seedTimeMinutes\":" << dl.seed_time_minutes
        << ",\"paused\":" << dl.paused << ",\"complete\":" << dl.complete << ",\"active\":" << !dl.finished_and_removed
        << ",\"stopReason\":\"" << json_escape(dl.stop_reason) << "\",\"errorCode\":\"" << json_escape(dl.error_code)
        << "\",\"errorMessage\":\"" << json_escape(dl.error_message) << "\",\"addedAt\":" << dl.added_at
        << ",\"completedAt\":" << dl.completed_at << ",\"totalBytes\":" << dl.total_bytes << ",\"downloadedBytes\":"
        << dl.done_bytes << ",\"uploadedBytes\":" << dl.uploaded_bytes << ",\"receivedBytes\":" << dl.downloaded_bytes
        << ",\"seedingSeconds\":" << dl.seeding_seconds << "}";
    const std::string json = oss.str();
    replace_file(record_path(dl.id), json.data(), json.size());
  }

  // The torrent's pieces and metadata, to go on without fetching or checking them again. Under mu_.
  void save_resume_locked(const lt::torrent_handle& h) {
    if (!h.is_valid() || !h.status(lt::status_flags_t{}).has_metadata) return;
    try {
      const auto atp = h.get_resume_data(lt::torrent_handle::save_info_dict | lt::torrent_handle::flush_disk_cache);
      const std::vector<char> data = lt::write_resume_data_buf(atp);
      replace_file(resume_path(torrent_id(h)), data.data(), data.size());
    } catch (const std::exception&) {
      // Saved again in a while.
    }
  }

  // The numbers that change all the time are saved now and then; what the person did, at once. Under mu_.
  void save_all_locked(bool force) {
    if (!force && now_ms() < next_save_ms_) return;
    next_save_ms_ = now_ms() + STATE_SAVE_INTERVAL_MS;
    std::set<lt::sha1_hash> saved;
    for (auto& [id, dl] : downloads_) {
      if (dl->finished_and_removed || !dl->handle.is_valid()) continue;
      serialize_transfer_locked(*dl);
      save_transfer_locked(*dl);
      if (saved.insert(dl->torrent).second && (force || dl->handle.need_save_resume_data())) save_resume_locked(dl->handle);
    }
  }

  // Under mu_, with the download already out of downloads_.
  void forget_transfer_locked(const PermanentDownload& dl) {
    std::error_code ec;
    fs::remove(record_path(dl.id), ec);
    for (const auto& [id, other] : downloads_) {
      if (other->torrent == dl.torrent) return;
    }
    fs::remove(resume_path(dl.torrent), ec);
  }

  // Only returns a handle owned by a live stream or active download (never a dying removed handle). Under mu_.
  lt::torrent_handle find_owned_torrent_locked(const lt::sha1_hash& hash) const {
    if (hash.is_all_zeros()) return {};
    if (active_stream_ && !active_stream_->closed.load() && active_stream_->handle.is_valid() &&
        torrent_id(active_stream_->handle) == hash) {
      return active_stream_->handle;
    }
    for (const auto& [id, dl] : downloads_) {
      if (dl->finished_and_removed || !dl->handle.is_valid()) continue;
      if (dl->torrent == hash) return dl->handle;
    }
    return {};
  }

  // libtorrent removes torrents asynchronously; wait until any unowned dying entry leaves the session
  // before calling add_torrent for the same info_hash so we never reuse an invalidating handle.
  void wait_for_unowned_torrent_removal_unlocked(std::unique_lock<std::mutex>& lock, const lt::sha1_hash& hash) {
    if (hash.is_all_zeros()) return;
    const auto deadline = now_ms() + 5000;
    while (g_running.load() && now_ms() < deadline) {
      if (find_owned_torrent_locked(hash).is_valid()) return;
      if (!session_->find_torrent(hash).is_valid()) return;
      lock.unlock();
      std::this_thread::sleep_for(std::chrono::milliseconds(15));
      lock.lock();
    }
  }

  // Puts the download's torrent in the session, or joins it when it is there. Under mu_.
  void add_to_session_locked(PermanentDownload& dl, lt::add_torrent_params atp) {
    lt::torrent_handle h = find_owned_torrent_locked(atp.info_hashes.get_best());
    if (h.is_valid()) {
      // libtorrent keeps one entry per torrent: this download joins it (the episode playing,
      // another episode of the season pack). Its file still goes to this download's folder,
      // once the metadata says which one it is.
      const fs::path existing = utf8_path(save_path_of(h));
      if (!existing.empty()) dl.storage_dir = existing;
    } else {
      dl.storage_dir = utf8_path(atp.save_path);
      atp.flags |= lt::torrent_flags::auto_managed;
      if (dl.paused) {
        atp.flags |= lt::torrent_flags::paused;
        atp.flags &= ~lt::torrent_flags::auto_managed;
      }
      h = session_->add_torrent(std::move(atp));
      apply_connection_limit(h);
      attach_fallback_trackers(h);
    }
    dl.handle = h;
    dl.on_disk = false;
    dl.flush_asked_ms = 0;
  }

  // The torrent as it was when last in the session. Under mu_.
  bool add_saved_torrent_locked(PermanentDownload& dl) {
    lt::add_torrent_params atp;
    const std::string resume = read_file(resume_path(dl.torrent));
    lt::error_code ec;
    if (!resume.empty()) atp = lt::read_resume_data(lt::span<char const>(resume.data(), static_cast<int>(resume.size())), ec);
    if (resume.empty() || ec) {
      if (dl.magnet_uri.empty()) return false;
      try {
        atp = torrent_params_from(dl.magnet_uri, "");
      } catch (const std::exception&) {
        return false;
      }
    }
    std::error_code fec;
    const bool usable = !dl.storage_dir.empty() && !is_inside(dl.storage_dir, stream_root_);
    atp.save_path = (usable ? dl.storage_dir : dl.save_dir).u8string();
    fs::create_directories(dl.save_dir, fec);
    add_to_session_locked(dl, std::move(atp));
    return true;
  }

  // The downloads of the last time the engine ran. Under mu_.
  void restore_transfers_locked() {
    resume_deletions_locked();
    std::vector<std::shared_ptr<PermanentDownload>> found;
    std::error_code ec;
    for (const auto& entry : fs::directory_iterator(transfers_dir_, ec)) {
      if (entry.path().extension() != ".json") continue;
      const std::string json = read_file(entry.path());
      auto dl = std::make_shared<PermanentDownload>();
      dl->id = extract_json_string(json, "id");
      if (dl->id.empty() || dl->id != sanitize_id(dl->id)) continue;
      std::istringstream(extract_json_string(json, "torrent")) >> dl->torrent;
      const auto absolute = [&](const std::string& path) {
        const fs::path p = utf8_path(path);
        return path.empty() ? fs::path() : (p.is_absolute() ? p : (downloads_root_ / p).lexically_normal());
      };
      const auto number = [&](const char* key) { return extract_json_int(json, key).value_or(0); };
      dl->save_dir = downloads_root_ / dl->id;
      dl->storage_dir = absolute(extract_json_string(json, "storageDir"));
      dl->final_file_path = absolute(extract_json_string(json, "file")).u8string();
      dl->name = extract_json_string(json, "name");
      dl->magnet_uri = extract_json_string(json, "magnetUri");
      dl->file_index_hint = static_cast<int>(extract_json_int(json, "fileIndexHint").value_or(-1));
      dl->selected_file_index = static_cast<int>(number("fileIndex"));
      dl->wanted = {static_cast<int>(number("seasonNumber")), static_cast<int>(number("episodeNumber")),
                    static_cast<int>(number("absoluteNumber"))};
      dl->blocked_extensions = extract_json_string(json, "blockedExtensions");
      dl->seeding_enabled = extract_json_bool(json, "seedingEnabled", false);
      dl->ratio_limit = extract_json_double(json, "ratioLimit").value_or(0.0);
      dl->seed_time_minutes = static_cast<int>(number("seedTimeMinutes"));
      dl->paused = extract_json_bool(json, "paused", false);
      dl->complete = extract_json_bool(json, "complete", false);
      dl->finished_and_removed = !extract_json_bool(json, "active", true);
      dl->stop_reason = extract_json_string(json, "stopReason");
      dl->error_code = extract_json_string(json, "errorCode");
      dl->error_message = extract_json_string(json, "errorMessage");
      dl->added_at = number("addedAt");
      dl->completed_at = number("completedAt");
      dl->total_bytes = number("totalBytes");
      dl->done_bytes = number("downloadedBytes");
      dl->uploaded_bytes = number("uploadedBytes");
      dl->downloaded_bytes = number("receivedBytes");
      dl->seeding_seconds = number("seedingSeconds");
      found.push_back(std::move(dl));
    }
    // In the order they came: whoever added a shared torrent first is the one that keeps its folder.
    std::sort(found.begin(), found.end(), [](const auto& a, const auto& b) { return a->added_at < b->added_at; });
    for (auto& dl : found) {
      if (dl->complete && !fs::exists(utf8_path(dl->final_file_path), ec)) {
        // Someone deleted the video: seeding would download it all again.
        fs::remove(record_path(dl->id), ec);
        continue;
      }
      if (!dl->finished_and_removed) {
        // The final path is settled again below, from the torrent itself.
        if (!dl->complete) dl->final_file_path.clear();
        if (!add_saved_torrent_locked(*dl)) continue;
      }
      downloads_[dl->id] = dl;
    }
    for (auto& [id, dl] : downloads_) {
      if (!dl->finished_and_removed) apply_run_state_locked(dl->handle);
    }
  }

  // The torrent runs while someone uses it and did not pause it. Under mu_.
  void apply_run_state_locked(const lt::torrent_handle& h) {
    if (!h.is_valid()) return;
    if (stream_uses_locked(h)) {
      // Someone is watching: it does not wait in the queue.
      h.unset_flags(lt::torrent_flags::auto_managed);
      h.resume();
      return;
    }
    bool wanted = false;
    for (const auto& dl : downloads_using_locked(h, nullptr)) wanted = wanted || !dl->paused;
    if (wanted) {
      h.set_flags(lt::torrent_flags::auto_managed);
      h.resume();
    } else {
      h.unset_flags(lt::torrent_flags::auto_managed);
      h.pause();
    }
  }

  // The download's part ends here; the torrent stays only if someone else uses it. Under mu_.
  void finish_download_locked(PermanentDownload& dl, const char* reason) {
    dl.stop_reason = reason;
    // To seed again later.
    save_resume_locked(dl.handle);
    dl.finished_and_removed = true;
    dl.paused = false;
    release_torrent_locked(dl.handle);
    save_transfer_locked(dl);
  }

  // The first extension of the torrent's files that was asked to be refused, if any.
  static std::string find_blocked_file(const lt::file_storage& files, const std::string& blocked_extensions) {
    if (blocked_extensions.empty()) return {};
    for (int i = 0; i < files.num_files(); ++i) {
      const std::string path = files.file_path(lt::file_index_t{i});
      const std::string ext = file_extension(path);
      if (!ext.empty() && blocked_extensions.find("," + ext + ",") != std::string::npos) return base_name(path);
    }
    return {};
  }

  // Once the metadata says what is in the torrent: which file it downloads. Under mu_.
  void choose_download_file_locked(PermanentDownload& dl, const lt::torrent_info& ti) {
    const auto& files = torrent_layout(ti);
    dl.name = ti.name();
    const std::string blocked = find_blocked_file(files, dl.blocked_extensions);
    if (!blocked.empty()) {
      dl.error_code = "blocked-file";
      dl.error_message = "O torrent contém um arquivo bloqueado: " + blocked;
      const lt::sha1_hash torrent = dl.torrent;
      dl.finished_and_removed = true;
      const Release release = release_torrent_locked(dl.handle);
      delete_when_torrent_leaves_locked(torrent, dl.save_dir, release != Release::keep);
      save_transfer_locked(dl);
      return;
    }
    dl.selected_file_index = dl.file_index_hint >= 0 && dl.file_index_hint < files.num_files()
                                 ? dl.file_index_hint
                                 : choose_episode_file(files, dl.wanted);
    claim_download_file_locked(dl, ti);
    save_transfer_locked(dl);
    save_resume_locked(dl.handle);
  }

  // Under mu_. Also brings the download's saved numbers up to date.
  std::string serialize_transfer_locked(PermanentDownload& dl) {
    lt::torrent_status st;
    DownloadProgress own;
    std::string state;
    bool queued = false;
    if (!dl.finished_and_removed && dl.handle.is_valid()) {
      st = dl.handle.status();
      own = download_progress_locked(dl, st);
      if (own.total > 0) {
        dl.total_bytes = own.total;
        dl.done_bytes = own.done;
      }
      dl.uploaded_bytes = st.all_time_upload;
      dl.downloaded_bytes = st.all_time_download;
      dl.seeding_seconds = std::chrono::duration_cast<std::chrono::seconds>(st.finished_duration).count();
      if (own.complete && !dl.complete) {
        dl.complete = true;
        dl.completed_at = epoch_ms();
      }
      dl.error_message = st.errc ? st.errc.message() : std::string();
      queued = static_cast<bool>(st.flags & lt::torrent_flags::paused) &&
               static_cast<bool>(st.flags & lt::torrent_flags::auto_managed);
      if (st.errc) state = "error";
      else if (dl.paused) state = "paused";
      else if (!st.has_metadata) state = "fetching-metadata";
      else if (own.complete) state = dl.seeding_enabled ? "seeding" : "completed";
      else if (st.state == lt::torrent_status::checking_files || st.state == lt::torrent_status::checking_resume_data)
        state = "checking";
      // All there, on its way to the download's folder.
      else if (own.total > 0 && own.done >= own.total) state = "finishing";
      else state = "downloading";
    } else {
      state = dl.complete ? "completed" : "error";
      own.percent = dl.complete ? 100.0 : 0.0;
    }

    const int total_seeds = st.num_complete >= 0 ? st.num_complete : st.list_seeds;
    const int total_peers = st.num_incomplete >= 0 ? st.num_incomplete : std::max(0, st.list_peers - st.list_seeds);

    std::ostringstream oss;
    oss << std::boolalpha << "{\"id\":\"" << json_escape(dl.id) << "\",\"infoHash\":\"" << to_hex(dl.torrent)
        << "\",\"name\":\"" << json_escape(dl.name) << "\",\"state\":\"" << state << "\",\"complete\":" << dl.complete
        << ",\"active\":" << !dl.finished_and_removed << ",\"paused\":" << dl.paused << ",\"queued\":" << queued
        << ",\"progress\":" << std::fixed << std::setprecision(2) << own.percent << ",\"downloadedBytes\":" << dl.done_bytes
        << ",\"totalBytes\":" << dl.total_bytes << ",\"uploadedBytes\":" << dl.uploaded_bytes
        << ",\"downloadRateBytesPerSec\":" << st.download_payload_rate << ",\"uploadRateBytesPerSec\":" << st.upload_payload_rate
        << ",\"ratio\":" << std::setprecision(3) << ratio_of(dl) << ",\"seedingSeconds\":" << dl.seeding_seconds
        << ",\"numPeers\":" << st.num_peers << ",\"numSeeds\":" << st.num_seeds << ",\"numConnections\":" << st.num_connections
        << ",\"knownPeers\":" << st.list_peers << ",\"knownSeeds\":" << st.list_seeds
        << ",\"totalSeeds\":" << total_seeds << ",\"totalPeers\":" << total_peers
        << ",\"seedingEnabled\":" << dl.seeding_enabled << ",\"ratioLimit\":"
        << dl.ratio_limit << ",\"seedTimeMinutes\":" << dl.seed_time_minutes << ",\"stopReason\":\"" << json_escape(dl.stop_reason)
        << "\",\"errorCode\":\"" << json_escape(dl.error_code) << "\",\"errorMessage\":\"" << json_escape(dl.error_message)
        << "\",\"addedAt\":" << dl.added_at << ",\"completedAt\":" << dl.completed_at << ",\"filePath\":\""
        << json_escape(dl.final_file_path) << "\"}";
    return oss.str();
  }

  static lt::sha1_hash torrent_id(const lt::torrent_handle& h) {
    if (!h.is_valid()) return {};
    try {
      return h.info_hashes().get_best();
    } catch (...) {
      return {};
    }
  }

  // Deletes path once the torrent has left the session (now, when it already has). Under mu_.
  void delete_when_torrent_leaves_locked(const lt::sha1_hash& torrent, const fs::path& path, bool torrent_left) {
    PendingDeletion pending;
    pending.torrent = torrent;
    pending.path = path;
    if (torrent_left) {
      pending.due_ms = now_ms() + 150;
      pending.give_up_ms = now_ms() + 15000;
    }
    pending_deletions_.push_back(std::move(pending));
    save_deletions_locked();
  }

  // The downloads still to delete are also on disk: the engine may end before the torrent leaves the
  // session, or while Windows does not let go of the video. Under mu_.
  void save_deletions_locked() {
    std::string names;
    for (const auto& pending : pending_deletions_) {
      if (is_inside(pending.path, downloads_root_)) names += pending.path.filename().u8string() + "\n";
    }
    if (names == saved_deletions_) return;
    saved_deletions_ = names;
    const fs::path file = transfers_dir_ / ".deletions";
    std::error_code ec;
    if (names.empty()) fs::remove(file, ec);
    else replace_file(file, names.data(), names.size());
  }

  // Before any torrent is in the session. Under mu_.
  void resume_deletions_locked() {
    std::istringstream names(read_file(transfers_dir_ / ".deletions"));
    for (std::string id; std::getline(names, id);) {
      if (id.empty() || id != sanitize_id(id)) continue;
      std::error_code ec;
      fs::remove_all(downloads_root_ / id, ec);
      saved_deletions_ += id + "\n";
      if (fs::exists(downloads_root_ / id, ec)) delete_when_torrent_leaves_locked({}, downloads_root_ / id, true);
    }
    save_deletions_locked();
  }

  // A download starting in a folder about to be deleted keeps it. Under mu_.
  void keep_folder_locked(const fs::path& folder) {
    pending_deletions_.erase(std::remove_if(pending_deletions_.begin(), pending_deletions_.end(),
                                            [&](const PendingDeletion& p) {
                                              return is_inside(p.path, folder) || is_inside(folder, p.path);
                                            }),
                             pending_deletions_.end());
    save_deletions_locked();
  }

  // Deletes what was waiting for the torrent to leave the session; libtorrent may hold the files
  // open a little longer, so each one is tried again for a while. Under mu_.
  void run_pending_deletions_locked() {
    const auto now = now_ms();
    pending_deletions_.erase(std::remove_if(pending_deletions_.begin(), pending_deletions_.end(),
                                            [&](const PendingDeletion& p) {
                                              if (p.due_ms == 0 || now < p.due_ms) return false;
                                              std::error_code ec;
                                              fs::remove_all(p.path, ec);
                                              return !ec || !fs::exists(p.path, ec) || now > p.give_up_ms;
                                            }),
                             pending_deletions_.end());
    save_deletions_locked();
  }

  // The stream, when it plays this torrent. Under mu_.
  bool stream_uses_locked(const lt::torrent_handle& h) const {
    return h.is_valid() && active_stream_ && !active_stream_->closed.load() && active_stream_->handle == h;
  }

  // The downloads still going (or seeding) that use this torrent, but except. Under mu_.
  std::vector<std::shared_ptr<PermanentDownload>> downloads_using_locked(const lt::torrent_handle& h,
                                                                         const PermanentDownload* except) const {
    std::vector<std::shared_ptr<PermanentDownload>> out;
    if (!h.is_valid()) return out;
    for (const auto& [id, dl] : downloads_) {
      if (dl.get() == except || dl->finished_and_removed) continue;
      if (dl->handle == h) out.push_back(dl);
    }
    return out;
  }

  // Fetches the files that the stream and the downloads of the torrent want, and no other. Under mu_.
  void apply_wanted_files_locked(const lt::torrent_handle& h, bool refuse_now = false) {
    if (!h.is_valid()) return;
    auto ti = h.torrent_file();
    if (!ti) return;
    const int num_files = torrent_layout(*ti).num_files();
    if (num_files <= 0) return;
    std::set<int> wanted;
    if (stream_uses_locked(h) && active_stream_->file_size > 0) wanted.insert(active_stream_->selected_file_index.load());
    for (const auto& dl : downloads_using_locked(h, nullptr)) {
      if (!dl->final_file_path.empty() && !dl->paused) wanted.insert(dl->selected_file_index);
    }
    if (wanted.empty()) return;

    // The others come last for a moment before they are refused, as the next episode of the pack may
    // be asked for right after: what comes of a refused file is kept apart, and libtorrent stops the
    // torrent ("file too short") when it has to put that in place before it is written.
    const auto before = h.get_file_priorities();
    std::vector<lt::download_priority_t> prios(num_files, lt::dont_download);
    bool wants_again = false;
    bool refuses_later = false;
    for (int i = 0; i < num_files; ++i) {
      const bool refused = i < static_cast<int>(before.size()) && before[i] == lt::dont_download;
      if (wanted.count(i) > 0) {
        prios[i] = lt::default_priority;
        wants_again = wants_again || refused;
      } else if (!refused && !refuse_now) {
        prios[i] = lt::low_priority;
        refuses_later = true;
      }
    }
    if (refuses_later) files_to_refuse_ms_.emplace(h, now_ms() + REFUSE_FILES_AFTER_MS);
    else files_to_refuse_ms_.erase(h);
    const bool files_changed =
        prios.size() != before.size() || !std::equal(prios.begin(), prios.end(), before.begin());
    if (wants_again) h.flush_cache();
    if (files_changed) h.prioritize_files(prios);
    if (stream_uses_locked(h) && active_stream_->file_size > 0) {
      prioritize_windows_locked(active_stream_);
    }
  }

  // Whoever stopped using the torrent is no longer listed: it stays for the others, or leaves the
  // session; the stream's temporary folder goes with it, never a download's file (libtorrent's
  // delete_files would also delete the files a download moved to its folder). Under mu_.
  Release release_torrent_locked(const lt::torrent_handle& h) {
    if (!h.is_valid()) return Release::remove;
    const std::size_t remaining = downloads_using_locked(h, nullptr).size() + (stream_uses_locked(h) ? 1 : 0);
    if (remaining > 0) {
      apply_wanted_files_locked(h);
      apply_run_state_locked(h);
      return Release::keep;
    }
    const lt::sha1_hash torrent = torrent_id(h);
    for (auto& pending : pending_deletions_) {
      if (pending.due_ms == 0 && pending.torrent == torrent) {
        pending.due_ms = now_ms() + 150;
        pending.give_up_ms = now_ms() + 15000;
      }
    }
    const fs::path save_path = utf8_path(save_path_of(h));
    files_to_refuse_ms_.erase(h);
    session_->remove_torrent(h);
    if (is_inside(save_path, stream_root_) && !same_path(save_path, stream_root_)) {
      delete_when_torrent_leaves_locked(torrent, save_path, true);
    }
    return Release::remove;
  }

  // In a torrent kept in a download's folder, the stream's file that no download wants is saved in
  // the stream's temporary folder, so it never ends up among the downloaded files. Under mu_.
  void keep_stream_file_apart_locked(const std::shared_ptr<StreamSession>& sess, const lt::torrent_info& ti) {
    const lt::torrent_handle& h = sess->handle;
    if (!stream_uses_locked(h) || is_inside(utf8_path(save_path_of(h)), stream_root_)) return;
    const int stream_file = sess->selected_file_index.load();
    for (const auto& dl : downloads_using_locked(h, nullptr)) {
      if (dl->selected_file_index == stream_file) return;
    }
    std::error_code ec;
    // Data already there is someone's: it is played where it is, and left there.
    if (fs::exists(current_file_path(h, ti, stream_file), ec)) return;
    const fs::path apart = sess->cache_dir / utf8_path(torrent_layout(ti).file_path(lt::file_index_t{stream_file}));
    h.rename_file(lt::file_index_t{stream_file}, apart.u8string());
  }

  // The download's file is saved in its own folder, the one the app lists and deletes, even when the
  // torrent is kept in another download's folder or the stream had put it in its temporary folder.
  // Under mu_.
  void claim_download_file_locked(PermanentDownload& dl, const lt::torrent_info& ti) {
    const lt::file_index_t index{dl.selected_file_index};
    const fs::path own = dl.save_dir / utf8_path(torrent_layout(ti).file_path(index));
    dl.final_file_path = own.u8string();
    const bool renamed = file_has_absolute_path(dl.handle, ti, index);
    // Saved relative to its own folder, or on its way there with the rest of the torrent.
    if (!renamed && same_path(dl.storage_dir, dl.save_dir)) return;
    if (same_path(current_file_path(dl.handle, ti, dl.selected_file_index), own)) return;
    for (const auto& other : downloads_using_locked(dl.handle, &dl)) {
      if (other->selected_file_index == dl.selected_file_index && !other->final_file_path.empty()) {
        // The same file, already saved by another download.
        dl.final_file_path = other->final_file_path;
        return;
      }
    }
    dl.handle.rename_file(index, own.u8string());
    dl.claim_retry_ms = now_ms() + 2000;
  }

  // Until its file is in its folder, asks again: Windows refuses to move a file someone has open
  // (the stream reading it). Under mu_.
  void finish_claim_locked(PermanentDownload& dl) {
    if (dl.claim_retry_ms == 0 || now_ms() < dl.claim_retry_ms) return;
    auto ti = dl.handle.torrent_file();
    if (!ti) return;
    const fs::path own = utf8_path(dl.final_file_path);
    if (same_path(current_file_path(dl.handle, *ti, dl.selected_file_index), own)) {
      dl.claim_retry_ms = 0;
      return;
    }
    dl.handle.rename_file(lt::file_index_t{dl.selected_file_index}, own.u8string());
    dl.claim_retry_ms = now_ms() + 2000;
  }

  // The download's own bytes: its file's, whoever else uses the torrent (is_seeding would wait for
  // the whole torrent, every episode of the season pack). Under mu_.
  DownloadProgress download_progress_locked(const PermanentDownload& dl, const lt::torrent_status& st) const {
    DownloadProgress out;
    out.done = st.total_wanted_done;
    out.total = st.total_wanted;
    out.percent = st.progress * 100.0;
    if (dl.final_file_path.empty()) return out;
    auto ti = dl.handle.torrent_file();
    if (!ti || dl.selected_file_index < 0 || dl.selected_file_index >= torrent_layout(*ti).num_files()) return out;
    const auto progress = dl.handle.file_progress(lt::torrent_handle::piece_granularity);
    if (dl.selected_file_index >= static_cast<int>(progress.size())) return out;
    out.total = torrent_layout(*ti).file_size(lt::file_index_t{dl.selected_file_index});
    out.done = std::min(out.total, progress[static_cast<std::size_t>(dl.selected_file_index)]);
    out.percent = out.total > 0 ? (100.0 * static_cast<double>(out.done)) / static_cast<double>(out.total) : 0.0;
    // Not before its file is in its folder: the torrent may leave the session, and its temporary
    // folder be deleted, as soon as the download is complete.
    out.arrived = out.total > 0 && out.done >= out.total && dl.claim_retry_ms == 0;
    out.complete = out.arrived && dl.on_disk;
    return out;
  }

  // Restores any stream-ignored pieces belonging to remaining permanent downloads (including paused
  // ones) when a limited-window stream leaves a shared torrent. Under mu_.
  void restore_download_pieces_after_stream_locked(const std::shared_ptr<StreamSession>& sess) {
    if (!sess || sess->piece_length <= 0 || sess->file_size <= 0 || !sess->handle.is_valid()) return;
    auto ti = sess->handle.torrent_file();
    if (!ti) return;
    const auto& layout = torrent_layout(*ti);
    const int stream_first = static_cast<int>(sess->file_offset / sess->piece_length);
    const int stream_last = static_cast<int>((sess->file_offset + sess->file_size - 1) / sess->piece_length);
    const auto current_prios = sess->handle.get_piece_priorities();
    std::vector<std::pair<lt::piece_index_t, lt::download_priority_t>> updates;
    std::set<int> restored;
    for (const auto& dl : downloads_using_locked(sess->handle, nullptr)) {
      if (dl->selected_file_index < 0 || dl->selected_file_index >= layout.num_files()) continue;
      const std::int64_t dl_size = layout.file_size(lt::file_index_t{dl->selected_file_index});
      if (dl_size <= 0) continue;
      const std::int64_t dl_off = layout.file_offset(lt::file_index_t{dl->selected_file_index});
      const int lo = std::max(stream_first, static_cast<int>(dl_off / sess->piece_length));
      const int hi = std::min(stream_last, static_cast<int>((dl_off + dl_size - 1) / sess->piece_length));
      for (int p = lo; p <= hi; ++p) {
        if (!restored.insert(p).second) continue;
        const bool ignored = current_prios.empty() || p >= static_cast<int>(current_prios.size()) ||
                             current_prios[static_cast<std::size_t>(p)] == lt::dont_download;
        if (ignored) updates.emplace_back(lt::piece_index_t{p}, lt::default_priority);
      }
    }
    if (!updates.empty()) {
      sess->handle.prioritize_pieces(updates);
    }
  }

  void destroy_stream_session(const std::shared_ptr<StreamSession>& sess) {
    if (!sess) return;
    sess->closed.store(true);
    piece_cv_.notify_all();
    if (sess->handle.is_valid()) {
      std::lock_guard<std::mutex> lock(mu_);
      sess->handle.clear_piece_deadlines();
      const lt::sha1_hash torrent = torrent_id(sess->handle);
      // A download of the same torrent keeps it, with its files: the stream only lets go.
      if (release_torrent_locked(sess->handle) == Release::keep) {
        restore_download_pieces_after_stream_locked(sess);
        // Its folder holds the stream's copy of a file no download wants, or the torrent itself
        // when the stream added it: it goes when the torrent leaves.
        delete_when_torrent_leaves_locked(torrent, sess->cache_dir, false);
        return;
      }
    }
    // Allow libtorrent async disk I/O to release file handles before final recursive sweep
    std::this_thread::sleep_for(std::chrono::milliseconds(150));
    std::error_code ec;
    fs::remove_all(sess->cache_dir, ec);
    if (ec) {
      std::lock_guard<std::mutex> lock(mu_);
      delete_when_torrent_leaves_locked({}, sess->cache_dir, true);
    }
  }

  void configure_stream_target_file(const std::shared_ptr<StreamSession>& sess,
                                    std::optional<int> explicit_index) {
    auto ti = sess->handle.torrent_file();
    if (!ti) return;
    const auto& files = torrent_layout(*ti);
    const int num_files = files.num_files();
    if (num_files <= 0) return;

    int chosen = 0;
    if (explicit_index.has_value() && *explicit_index >= 0 && *explicit_index < num_files) {
      chosen = *explicit_index;
    } else if (sess->file_index_hint.has_value() && *sess->file_index_hint >= 0 &&
               *sess->file_index_hint < num_files) {
      chosen = *sess->file_index_hint;
    } else {
      chosen = choose_episode_file(files, sess->wanted);
    }

    const std::int64_t chosen_offset = files.file_offset(lt::file_index_t{chosen});
    const std::int64_t chosen_size = files.file_size(lt::file_index_t{chosen});
    const std::string chosen_rel_path = files.file_path(lt::file_index_t{chosen});
    const int chosen_piece_length = ti->piece_length();

    {
      std::lock_guard<std::mutex> lock(mu_);
      const bool switching_file = sess->file_size > 0 && sess->selected_file_index.load() != chosen;
      sess->selected_file_index.store(chosen);
      sess->file_offset = chosen_offset;
      sess->file_size = chosen_size;
      sess->file_rel_path = chosen_rel_path;
      sess->piece_length = chosen_piece_length;
      if (switching_file) {
        std::lock_guard<std::mutex> rlock(sess->readers_mu);
        sess->readers.clear();
      }
      attach_fallback_trackers(sess->handle);
      keep_stream_file_apart_locked(sess, *ti);
      // The stream's file, and still those of the downloads that share the torrent (also applies
      // the stream's window priorities and piece deadlines).
      apply_wanted_files_locked(sess->handle);
    }
  }

  void attach_fallback_trackers(const lt::torrent_handle& h) const {
    if (!discovery_ || !h.is_valid()) return;
    // Never announce private torrents (private=1) to public fallback trackers.
    auto ti = h.torrent_file();
    if (!ti || ti->priv()) return;
    std::set<std::string> existing;
    for (const auto& entry : h.trackers()) {
      existing.insert(entry.url);
    }
    int added = 0;
    for (const auto& tr : FALLBACK_PUBLIC_TRACKERS) {
      if (existing.insert(tr).second) {
        h.add_tracker(lt::announce_entry(tr));
        ++added;
      }
    }
    if (added > 0) {
      h.force_reannounce();
      h.force_dht_announce();
    }
  }

  // What to fetch first: the ends of the file, and what comes after the place of each reader (its
  // beginning, while no one reads it). In "window" mode, pieces outside head/tail and the 48 MiB
  // sliding window are kept at dont_download unless an active permanent download wants them.
  void prioritize_windows(const std::shared_ptr<StreamSession>& sess) {
    std::lock_guard<std::mutex> lock(mu_);
    prioritize_windows_locked(sess);
  }

  void prioritize_windows_locked(const std::shared_ptr<StreamSession>& sess) {
    if (!sess || sess->piece_length <= 0 || sess->file_size <= 0 || !sess->handle.is_valid()) return;
    std::vector<std::int64_t> reader_offsets;
    {
      std::lock_guard<std::mutex> lock(sess->readers_mu);
      reader_offsets.reserve(sess->readers.size());
      for (const auto& [id, offset] : sess->readers) reader_offsets.push_back(offset);
    }

    const std::int64_t file_end = sess->file_offset + sess->file_size - 1;
    const auto piece_at = [&](std::int64_t offset) {
      return static_cast<int>(std::min(file_end, sess->file_offset + std::max<std::int64_t>(0, offset)) / sess->piece_length);
    };
    const int first_file_piece = piece_at(0);
    const int last_file_piece = piece_at(sess->file_size - 1);
    const auto have = sess->handle.status(lt::torrent_handle::query_pieces).pieces;

    const bool window_mode = limits_.stream_buffer_mode == "window";
    const int span = last_file_piece - first_file_piece + 1;
    std::vector<bool> allowed(static_cast<std::size_t>(span), !window_mode);
    if (window_mode) {
      const auto allow_range = [&](int first, int last) {
        const int lo = std::max(first_file_piece, first);
        const int hi = std::min(last_file_piece, last);
        for (int p = lo; p <= hi; ++p) allowed[static_cast<std::size_t>(p - first_file_piece)] = true;
      };
      allow_range(piece_at(0), piece_at(HEAD_TAIL_PRIORITY_BYTES));
      allow_range(piece_at(sess->file_size - HEAD_TAIL_PRIORITY_BYTES), last_file_piece);
      if (reader_offsets.empty()) {
        allow_range(piece_at(0), piece_at(STREAM_LIMITED_WINDOW_BYTES));
      } else {
        for (std::int64_t offset : reader_offsets) {
          allow_range(piece_at(offset), piece_at(offset + STREAM_LIMITED_WINDOW_BYTES));
        }
      }
      // Never block any piece wanted by an active permanent download sharing this torrent.
      if (auto ti = sess->handle.torrent_file()) {
        const auto& layout = torrent_layout(*ti);
        for (const auto& dl : downloads_using_locked(sess->handle, nullptr)) {
          if (dl->paused || dl->final_file_path.empty()) continue;
          if (dl->selected_file_index < 0 || dl->selected_file_index >= layout.num_files()) continue;
          const std::int64_t dl_size = layout.file_size(lt::file_index_t{dl->selected_file_index});
          if (dl_size <= 0) continue;
          const std::int64_t dl_off = layout.file_offset(lt::file_index_t{dl->selected_file_index});
          const int dl_first = static_cast<int>(dl_off / sess->piece_length);
          const int dl_last = static_cast<int>((dl_off + dl_size - 1) / sess->piece_length);
          allow_range(dl_first, dl_last);
        }
      }
    }

    const auto current_prios = sess->handle.get_piece_priorities();
    std::vector<std::pair<lt::piece_index_t, lt::download_priority_t>> updates;
    updates.reserve(static_cast<std::size_t>(span));
    bool unlocked_pieces = false;
    for (int p = first_file_piece; p <= last_file_piece; ++p) {
      const bool has_p = p < static_cast<int>(have.size()) && have[lt::piece_index_t{p}];
      const auto desired =
          (allowed[static_cast<std::size_t>(p - first_file_piece)] || has_p) ? lt::default_priority : lt::dont_download;
      const bool had_prio = !current_prios.empty() && p < static_cast<int>(current_prios.size());
      if (!had_prio || current_prios[static_cast<std::size_t>(p)] != desired) {
        if (desired != lt::dont_download && (!had_prio || current_prios[static_cast<std::size_t>(p)] == lt::dont_download)) {
          unlocked_pieces = true;
        }
        updates.emplace_back(lt::piece_index_t{p}, desired);
      }
    }
    if (!updates.empty()) {
      sess->handle.prioritize_pieces(updates);
      if (unlocked_pieces) {
        // Wake peer connections immediately when transitioning out of partial-seed ("finished") state.
        apply_connection_limit(sess->handle);
        sess->handle.resume();
      }
    }

    std::map<int, int> deadlines;
    const auto want = [&](int first, int last, int step_ms) {
      int deadline_ms = 0;
      for (int p = first; p <= last; ++p) {
        if (p < static_cast<int>(have.size()) && have[lt::piece_index_t{p}]) continue;
        const auto [it, added] = deadlines.emplace(p, deadline_ms);
        if (!added) it->second = std::min(it->second, deadline_ms);
        deadline_ms += step_ms;
      }
    };
    // The first and last 2 MiB: the MKV's header and index, the MP4's moov.
    want(piece_at(0), piece_at(HEAD_TAIL_PRIORITY_BYTES), 0);
    want(piece_at(sess->file_size - HEAD_TAIL_PRIORITY_BYTES), piece_at(sess->file_size - 1), 0);
    if (reader_offsets.empty()) want(piece_at(0), piece_at(STREAM_WINDOW_BYTES), 40);
    for (std::int64_t offset : reader_offsets) want(piece_at(offset), piece_at(offset + STREAM_WINDOW_BYTES), 40);

    sess->handle.clear_piece_deadlines();
    for (const auto& [piece, deadline_ms] : deadlines) {
      sess->handle.set_piece_deadline(lt::piece_index_t{piece}, deadline_ms);
    }
  }

  // Fallback read directly from the selected file on disk when libtorrent has already verified
  // `piece_idx` but read_piece_alert reported a transient storage/partfile error.
  bool read_file_bytes_from_disk(const std::shared_ptr<StreamSession>& sess,
                                 int file_index,
                                 int piece_idx,
                                 std::int64_t file_cursor,
                                 std::int64_t count,
                                 std::vector<char>& out) {
    if (!sess || count <= 0 || !sess->handle.is_valid()) return false;
    fs::path file_path;
    try {
      if (!sess->handle.have_piece(lt::piece_index_t{piece_idx})) return false;
      std::lock_guard<std::mutex> lock(mu_);
      auto ti = sess->handle.torrent_file();
      if (!ti || file_index < 0 || file_index >= torrent_layout(*ti).num_files()) return false;
      file_path = current_file_path(sess->handle, *ti, file_index);
    } catch (const lt::system_error&) {
      return false;
    }
    std::error_code ec;
    const auto disk_size = fs::file_size(file_path, ec);
    if (ec || static_cast<std::int64_t>(disk_size) < file_cursor + count) return false;
    std::ifstream in(file_path, std::ios::binary);
    if (!in) return false;
    in.seekg(file_cursor, std::ios::beg);
    if (!in) return false;
    out.resize(static_cast<std::size_t>(count));
    in.read(out.data(), count);
    return in.gcount() == count;
  }

  // The piece as it arrived, waiting for it as long as someone wants it. It comes from libtorrent and
  // not from the file: a piece counts as downloaded before it is written, and until then the file has
  // zeros in its place. Null when the stream or whoever asked for it ends.
  std::shared_ptr<const PieceRead> read_piece(const std::shared_ptr<StreamSession>& sess,
                                              int piece,
                                              int expected_file_index,
                                              socket_t client) {
    const std::pair<lt::torrent_handle, int> key{sess->handle, piece};
    int failures = 0;
    while (g_running.load() && !sess->closed.load() && sess->selected_file_index.load() == expected_file_index &&
           sess->handle.is_valid() && !client_left(client)) {
      sess->last_activity_ms.store(now_ms());
      bool has_piece = false;
      try {
        has_piece = sess->handle.have_piece(lt::piece_index_t{piece});
      } catch (const lt::system_error&) {
        return nullptr;
      }
      if (!has_piece) {
        std::unique_lock<std::mutex> lock(piece_mu_);
        piece_cv_.wait_for(lock, std::chrono::milliseconds(100));
        continue;
      }

      std::shared_ptr<PieceRead> read;
      bool ask = false;
      {
        std::lock_guard<std::mutex> lock(piece_mu_);
        auto& pending = piece_reads_[key];
        if (!pending) {
          pending = std::make_shared<PieceRead>();
          ask = true;
        }
        read = pending;
      }
      if (ask) {
        try {
          sess->handle.read_piece(lt::piece_index_t{piece});
        } catch (const lt::system_error&) {
          std::lock_guard<std::mutex> lock(piece_mu_);
          const auto pending = piece_reads_.find(key);
          if (pending != piece_reads_.end() && pending->second == read) piece_reads_.erase(pending);
          return nullptr;
        }
      }
      std::string err_msg;
      {
        std::unique_lock<std::mutex> lock(piece_mu_);
        piece_cv_.wait_for(lock, std::chrono::seconds(10), [&]() {
          return read->finished || sess->closed.load() ||
                 sess->selected_file_index.load() != expected_file_index || !g_running.load();
        });
        if (read->finished && read->size > 0) return read;
        err_msg = read->error;
        // No answer or error: the next try asks again.
        const auto pending = piece_reads_.find(key);
        if (pending != piece_reads_.end() && pending->second == read) piece_reads_.erase(pending);
      }
      ++failures;
      if (failures == 1) {
        std::cerr << "[read_piece] sid=" << sess->session_id << " piece=" << piece
                  << " failed: " << (err_msg.empty() ? "timeout/empty" : err_msg) << "\n";
      }
      if (failures == 1 || failures == 5) {
        try {
          sess->handle.flush_cache();
        } catch (const lt::system_error&) {
          return nullptr;
        }
      }
      // The disk refused it persistently (e.g., file deleted or partfile error); caller may try disk fallback.
      if (failures >= 25) return nullptr;
      std::this_thread::sleep_for(std::chrono::milliseconds(std::min(300, 100 + failures * 20)));
    }
    return nullptr;
  }

  static bool send_all(socket_t client, const char* data, std::int64_t size) {
    while (size > 0) {
      const int sent = send(client, data, static_cast<int>(std::min<std::int64_t>(size, 256 * 1024)), 0);
      if (sent <= 0) return false;
      data += sent;
      size -= sent;
    }
    return true;
  }

  std::string serialize_stream_status(const std::shared_ptr<StreamSession>& sess) {
    if (!sess || sess->closed.load() || !sess->handle.is_valid()) {
      throw NotFoundError("Sessão de streaming não encontrada.");
    }
    lt::torrent_status st;
    std::shared_ptr<const lt::torrent_info> ti;
    try {
      st = sess->handle.status(lt::torrent_handle::query_pieces);
      ti = sess->handle.torrent_file();
    } catch (const lt::system_error&) {
      throw NotFoundError("Sessão de streaming encerrada.");
    }

    std::string buffer_mode;
    bool download_wants_stream_file = false;
    int selected_file_index = 0;
    std::int64_t file_offset = 0;
    std::int64_t file_size = 0;
    std::string file_rel_path;
    int piece_length = 0;
    std::vector<std::int64_t> reader_offsets;
    {
      std::lock_guard<std::mutex> lock(mu_);
      buffer_mode = limits_.stream_buffer_mode;
      selected_file_index = sess->selected_file_index.load();
      file_offset = sess->file_offset;
      file_size = sess->file_size;
      file_rel_path = sess->file_rel_path;
      piece_length = sess->piece_length;
      for (const auto& dl : downloads_using_locked(sess->handle, nullptr)) {
        if (!dl->paused && !dl->final_file_path.empty() && dl->selected_file_index == selected_file_index) {
          download_wants_stream_file = true;
          break;
        }
      }
    }
    {
      std::lock_guard<std::mutex> lock(sess->readers_mu);
      reader_offsets.reserve(sess->readers.size());
      for (const auto& [id, offset] : sess->readers) reader_offsets.push_back(offset);
    }

    std::string state = "fetching-metadata";
    double buffer_pct = 0.0;
    std::int64_t downloaded = 0;
    bool window_buffered = false;
    if (st.has_metadata && piece_length > 0 && file_size > 0) {
      const std::int64_t file_end = file_offset + file_size - 1;
      const auto piece_at = [&](std::int64_t offset) {
        return static_cast<int>(std::min(file_end, file_offset + std::max<std::int64_t>(0, offset)) / piece_length);
      };
      const int head_start = piece_at(0);
      const int head_end = piece_at(HEAD_TAIL_PRIORITY_BYTES);
      const int tail_start = std::max(head_end + 1, piece_at(file_size - HEAD_TAIL_PRIORITY_BYTES));
      const int tail_end = piece_at(file_size - 1);
      int total_req = 0;
      int have_req = 0;
      for (int p = head_start; p <= head_end; ++p) {
        ++total_req;
        if (p < static_cast<int>(st.pieces.size()) && st.pieces[lt::piece_index_t{p}]) ++have_req;
      }
      for (int p = tail_start; p <= tail_end; ++p) {
        ++total_req;
        if (p < static_cast<int>(st.pieces.size()) && st.pieces[lt::piece_index_t{p}]) ++have_req;
      }
      buffer_pct = total_req > 0 ? (100.0 * static_cast<double>(have_req) / static_cast<double>(total_req)) : 0.0;
      state = (have_req >= total_req && total_req > 0) ? "streaming" : "buffering";
      const auto progress = sess->handle.file_progress(lt::torrent_handle::piece_granularity);
      if (selected_file_index >= 0 && selected_file_index < static_cast<int>(progress.size())) {
        downloaded = progress[static_cast<std::size_t>(selected_file_index)];
      }
      if (buffer_mode == "window" && !download_wants_stream_file && downloaded < file_size) {
        const auto range_ready = [&](int first, int last) {
          for (int p = first; p <= last; ++p) {
            if (p >= static_cast<int>(st.pieces.size()) || !st.pieces[lt::piece_index_t{p}]) return false;
          }
          return true;
        };
        bool ok = range_ready(head_start, head_end) &&
                  range_ready(piece_at(file_size - HEAD_TAIL_PRIORITY_BYTES), piece_at(file_size - 1));
        if (ok) {
          if (reader_offsets.empty()) {
            ok = range_ready(piece_at(0), piece_at(STREAM_LIMITED_WINDOW_BYTES));
          } else {
            for (std::int64_t offset : reader_offsets) {
              if (!range_ready(piece_at(offset), piece_at(offset + STREAM_LIMITED_WINDOW_BYTES))) {
                ok = false;
                break;
              }
            }
          }
        }
        window_buffered = ok;
      }
    }

    const int stream_total_seeds = st.num_complete >= 0 ? st.num_complete : st.list_seeds;
    const int stream_total_peers = st.num_incomplete >= 0 ? st.num_incomplete : std::max(0, st.list_peers - st.list_seeds);

    std::ostringstream oss;
    oss << "{\"sessionId\":\"" << json_escape(sess->session_id) << "\","
        << "\"state\":\"" << state << "\","
        << "\"downloadRateBytesPerSec\":" << st.download_rate << ","
        << "\"uploadRateBytesPerSec\":" << st.upload_rate << ","
        << "\"numPeers\":" << st.num_peers << ","
        << "\"numSeeds\":" << st.num_seeds << ","
        << "\"numConnections\":" << st.num_connections << ","
        << "\"knownPeers\":" << st.list_peers << ","
        << "\"knownSeeds\":" << st.list_seeds << ","
        << "\"totalSeeds\":" << stream_total_seeds << ","
        << "\"totalPeers\":" << stream_total_peers << ","
        << "\"bufferPercent\":" << std::fixed << std::setprecision(1) << buffer_pct << ","
        << "\"downloadedBytes\":" << downloaded << ","
        << "\"streamBufferMode\":\"" << json_escape(buffer_mode) << "\","
        << "\"windowBuffered\":" << (window_buffered ? "true" : "false") << ","
        << "\"selectedFileIndex\":" << selected_file_index << ","
        << "\"selectedFileName\":\"" << json_escape(base_name(file_rel_path)) << "\","
        << "\"selectedFileSizeBytes\":" << file_size << ","
        << "\"files\":[";
    if (ti) {
      const auto& files = torrent_layout(*ti);
      for (int i = 0; i < files.num_files(); ++i) {
        if (i > 0) oss << ",";
        oss << "{\"index\":" << i << ",\"path\":\"" << json_escape(files.file_path(lt::file_index_t{i}))
            << "\",\"sizeBytes\":" << files.file_size(lt::file_index_t{i}) << "}";
      }
    }
    oss << "]}";
    return oss.str();
  }

  void alert_loop() {
    while (g_running.load()) {
      try {
      session_->wait_for_alert(std::chrono::milliseconds(250));
      std::vector<lt::alert*> alerts;
      session_->pop_alerts(&alerts);
      bool piece_arrived = false;
      std::set<lt::torrent_handle> flushed;
      std::set<lt::torrent_handle> failed;
      std::set<lt::torrent_handle> file_prio_updated;
      for (lt::alert* a : alerts) {
        if (lt::alert_cast<lt::piece_finished_alert>(a)) {
          piece_arrived = true;
        } else if (const auto* read = lt::alert_cast<lt::read_piece_alert>(a)) {
          std::lock_guard<std::mutex> lock(piece_mu_);
          const auto pending = piece_reads_.find({read->handle, static_cast<int>(read->piece)});
          if (pending != piece_reads_.end()) {
            pending->second->finished = true;
            if (!read->error) {
              pending->second->data = read->buffer;
              pending->second->size = read->size;
            } else {
              pending->second->error = read->error.message();
            }
            piece_reads_.erase(pending);
            piece_arrived = true;
          }
        } else if (const auto* flush = lt::alert_cast<lt::cache_flushed_alert>(a)) {
          flushed.insert(flush->handle);
        } else if (const auto* fprio = lt::alert_cast<lt::file_prio_alert>(a)) {
          file_prio_updated.insert(fprio->handle);
        } else if (const auto* error = lt::alert_cast<lt::torrent_error_alert>(a)) {
          std::cerr << "[torrent_error] " << error->message() << "\n";
          failed.insert(error->handle);
        }
      }
      if (piece_arrived) {
        piece_cv_.notify_all();
      }

      // Check idle ephemeral stream watchdog
      std::shared_ptr<StreamSession> expired;
      {
        std::lock_guard<std::mutex> lock(mu_);
        if (active_stream_ && (now_ms() - active_stream_->last_activity_ms.load()) > idle_timeout_ms_) {
          expired = active_stream_;
          active_stream_.reset();
          sync_stream_connection_policy_locked();
        }
        run_pending_deletions_locked();
        for (const auto& h : file_prio_updated) {
          if (stream_uses_locked(h) && active_stream_->file_size > 0) {
            prioritize_windows_locked(active_stream_);
          }
        }
        for (const auto& h : failed) {
          // An error stops the torrent, often for something that has passed (a piece that was still
          // being written when its file changed place).
          if (!h.is_valid() || error_retries_[h]++ >= MAX_ERROR_RETRIES) continue;
          h.clear_error();
          apply_wanted_files_locked(h);
          apply_run_state_locked(h);
        }
        std::set<lt::torrent_handle> file_chosen;
        // Check permanent download completion & seeding policy
        for (auto& [id, dl] : downloads_) {
          if (dl->finished_and_removed || !dl->handle.is_valid()) continue;
          auto st = dl->handle.status();
          if (st.has_metadata && dl->final_file_path.empty()) {
            auto ti = dl->handle.torrent_file();
            if (ti && torrent_layout(*ti).num_files() > 0) choose_download_file_locked(*dl, *ti);
            if (dl->finished_and_removed) continue;
            file_chosen.insert(dl->handle);
          }
          finish_claim_locked(*dl);
          if (dl->check_file && dl->claim_retry_ms == 0) {
            dl->check_file = false;
            // Without this it would download again what it has.
            if (!download_progress_locked(*dl, st).arrived) dl->handle.force_recheck();
          }
          if (dl->flush_asked_ms > 0 && flushed.count(dl->handle) > 0) dl->on_disk = true;
          const DownloadProgress progress = download_progress_locked(*dl, st);
          if (progress.arrived && !dl->on_disk && now_ms() - dl->flush_asked_ms > FLUSH_RETRY_MS) {
            dl->flush_asked_ms = now_ms();
            dl->handle.flush_cache();
          }
          if (!progress.complete) continue;
          const bool just_completed = !dl->complete;
          serialize_transfer_locked(*dl);
          if (!dl->seeding_enabled) {
            finish_download_locked(*dl, "disabled");
          } else if (dl->ratio_limit > 0.0 && ratio_of(*dl) >= dl->ratio_limit) {
            finish_download_locked(*dl, "ratio");
          } else if (dl->seed_time_minutes > 0 && dl->seeding_seconds >= dl->seed_time_minutes * 60LL) {
            finish_download_locked(*dl, "time");
          } else if (just_completed) {
            save_transfer_locked(*dl);
            save_resume_locked(dl->handle);
          }
        }
        // Once, with the files of all who use the torrent.
        for (const auto& h : file_chosen) {
          attach_fallback_trackers(h);
          apply_wanted_files_locked(h);
        }
        for (auto it = files_to_refuse_ms_.begin(); it != files_to_refuse_ms_.end();) {
          const auto [h, due_ms] = *it++;
          if (now_ms() < due_ms) continue;
          files_to_refuse_ms_.erase(h);
          apply_wanted_files_locked(h, true);
        }
        save_all_locked(false);
      }
      if (expired) {
        destroy_stream_session(expired);
      }
      } catch (const std::exception& ex) {
        std::cerr << "[alert_loop] " << ex.what() << "\n";
      }
    }
  }

  fs::path stream_root_;
  fs::path downloads_root_;
  fs::path transfers_dir_;
  std::int64_t idle_timeout_ms_;
  bool discovery_ = true;
  bool keep_stream_connections_warm_ = false;
  EngineLimits limits_;
  std::int64_t next_save_ms_ = 0;
  std::unique_ptr<lt::session> session_;
  std::thread alert_thread_;
  std::mutex mu_;
  std::shared_ptr<StreamSession> active_stream_;
  std::map<std::string, std::shared_ptr<PermanentDownload>> downloads_;
  std::vector<PendingDeletion> pending_deletions_;
  std::string saved_deletions_;
  // When to refuse the files no one wants of each torrent. Under mu_.
  std::map<lt::torrent_handle, std::int64_t> files_to_refuse_ms_;
  std::mutex piece_mu_;
  std::condition_variable piece_cv_;
  // How many times each torrent went on by itself after an error. Only the alert thread's.
  std::map<lt::torrent_handle, int> error_retries_;
  // The pieces asked of libtorrent and not answered yet. Under piece_mu_.
  std::map<std::pair<lt::torrent_handle, int>, std::shared_ptr<PieceRead>> piece_reads_;
};

static void send_json(socket_t sock, int status, const std::string& json) {
  std::ostringstream oss;
  oss << "HTTP/1.1 " << status << (status == 200 ? " OK" : status == 404 ? " Not Found" : " Error") << "\r\n"
      << "Content-Type: application/json\r\n"
      << "Content-Length: " << json.size() << "\r\n"
      << "Connection: close\r\n\r\n"
      << json;
  std::string data = oss.str();
  send(sock, data.data(), static_cast<int>(data.size()), 0);
}

static void handle_client(socket_t client, TorrentEngineApp* app, const std::string& token) {
  std::string req;
  char tmp[4096];
  size_t header_end = std::string::npos;
  size_t content_length = 0;

  while (req.size() < 256 * 1024) {
    int n = recv(client, tmp, sizeof(tmp), 0);
    if (n <= 0) break;
    req.append(tmp, n);
    if (header_end == std::string::npos) {
      header_end = req.find("\r\n\r\n");
      if (header_end != std::string::npos) {
        std::string hdrs = req.substr(0, header_end);
        auto cl_pos = hdrs.find("Content-Length:");
        if (cl_pos == std::string::npos) cl_pos = hdrs.find("content-length:");
        if (cl_pos != std::string::npos) {
          content_length = static_cast<size_t>(std::stoul(hdrs.substr(cl_pos + 15)));
        }
      }
    }
    if (header_end != std::string::npos && req.size() >= header_end + 4 + content_length) {
      break;
    }
  }

  if (header_end == std::string::npos) {
    close_socket(client);
    return;
  }

  std::string header_block = req.substr(0, header_end);
  std::string body = req.substr(header_end + 4, content_length);

  std::istringstream hss(header_block);
  std::string method, path, version;
  hss >> method >> path >> version;

  std::map<std::string, std::string> headers;
  std::string line;
  std::getline(hss, line);
  while (std::getline(hss, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    auto colon = line.find(':');
    if (colon == std::string::npos) continue;
    std::string k = line.substr(0, colon);
    std::string v = line.substr(colon + 1);
    std::transform(k.begin(), k.end(), k.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    auto first_non_space = v.find_first_not_of(" \t");
    headers[k] = first_non_space == std::string::npos ? "" : v.substr(first_non_space);
  }

  if (!token.empty() && headers["x-anisync-token"] != token) {
    send_json(client, 401, "{\"error\":\"unauthorized\"}");
    close_socket(client);
    return;
  }

  try {
    if (method == "GET" && path == "/health") {
      send_json(client, 200, std::string("{\"ok\":true,\"libtorrentVersion\":\"") + LIBTORRENT_VERSION + "\"}");
    } else if (method == "POST" && path == "/stream/start") {
      std::string magnet = extract_json_string(body, "magnetUri");
      auto idx = extract_json_int(body, "fileIndexHint");
      std::optional<int> hint = idx.has_value() ? std::optional<int>(static_cast<int>(*idx)) : std::nullopt;
      WantedEpisode wanted;
      wanted.season = static_cast<int>(extract_json_int(body, "seasonNumber").value_or(0));
      wanted.episode = static_cast<int>(extract_json_int(body, "episodeNumber").value_or(0));
      wanted.absolute = static_cast<int>(extract_json_int(body, "absoluteNumber").value_or(0));
      send_json(client, 200, app->start_stream(magnet, extract_json_string(body, "torrentFile"), hint, wanted));
    } else if (method == "GET" && path == "/transfers") {
      send_json(client, 200, app->list_transfers());
    } else if (method == "POST" && path == "/settings") {
      EngineLimits limits = app->get_limits();
      const auto number = [&](const char* key, int fallback) {
        const auto value = extract_json_int(body, key).value_or(fallback);
        return static_cast<int>(std::clamp<std::int64_t>(value, 0, 2000000000LL));
      };
      limits.download_rate = number("downloadRateLimit", limits.download_rate);
      limits.upload_rate = number("uploadRateLimit", limits.upload_rate);
      limits.connections = number("maxConnections", limits.connections);
      limits.connections_per_torrent = number("maxConnectionsPerTorrent", limits.connections_per_torrent);
      limits.active_downloads = number("maxActiveDownloads", limits.active_downloads);
      limits.active_seeds = number("maxActiveSeeds", limits.active_seeds);
      const std::string mode = extract_json_string(body, "streamBufferMode");
      if (mode == "window" || mode == "full") {
        limits.stream_buffer_mode = mode;
      }
      app->set_limits(limits);
      send_json(client, 200, "{\"ok\":true}");
    } else if (path.rfind("/stream/", 0) == 0) {
      auto rest = path.substr(8);
      auto slash = rest.find('/');
      std::string sid = slash == std::string::npos ? rest : rest.substr(0, slash);
      std::string sub = slash == std::string::npos ? "" : rest.substr(slash);

      if (method == "GET" && sub == "/status") {
        send_json(client, 200, app->get_stream_status(sid));
      } else if (method == "POST" && sub == "/heartbeat") {
        app->heartbeat_stream(sid);
        send_json(client, 200, "{\"ok\":true}");
      } else if (method == "POST" && sub == "/select-file") {
        auto idx = extract_json_int(body, "fileIndex");
        send_json(client, 200, app->select_stream_file(sid, static_cast<int>(idx.value_or(0))));
      } else if (method == "POST" && sub == "/stop") {
        app->stop_stream(sid);
        send_json(client, 200, "{\"cleaned\":true}");
      } else if ((method == "GET" || method == "HEAD") && sub == "/data") {
        std::int64_t r_start = 0;
        std::optional<std::int64_t> r_end;
        auto range_it = headers.find("range");
        if (range_it != headers.end() && range_it->second.rfind("bytes=", 0) == 0) {
          std::string spec = range_it->second.substr(6);
          auto dash = spec.find('-');
          if (dash != std::string::npos) {
            std::string s_part = spec.substr(0, dash);
            std::string e_part = spec.substr(dash + 1);
            if (!s_part.empty()) r_start = std::stoll(s_part);
            if (!e_part.empty()) r_end = std::stoll(e_part);
          }
        }
        using RangeRes = TorrentEngineApp::StreamRangeResult;
        const RangeRes range_res = app->serve_stream_range(sid, r_start, r_end, method == "HEAD", client);
        if (range_res == RangeRes::not_found) {
          send_json(client, 404, "{\"error\":\"stream_not_found\"}");
        } else if (range_res == RangeRes::not_ready) {
          send_json(client, 503, "{\"error\":\"stream_not_ready\"}");
        }
      } else {
        send_json(client, 404, "{\"error\":\"not_found\"}");
      }
    } else if (method == "POST" && path == "/download/start") {
      std::string id = extract_json_string(body, "id");
      std::string magnet = extract_json_string(body, "magnetUri");
      auto idx = extract_json_int(body, "fileIndexHint");
      bool seeding = extract_json_bool(body, "enabled", false);
      double ratio = extract_json_double(body, "ratioLimit").value_or(0.0);
      int seed_min = static_cast<int>(extract_json_int(body, "seedTimeMinutes").value_or(0));
      WantedEpisode wanted;
      wanted.season = static_cast<int>(extract_json_int(body, "seasonNumber").value_or(0));
      wanted.episode = static_cast<int>(extract_json_int(body, "episodeNumber").value_or(0));
      wanted.absolute = static_cast<int>(extract_json_int(body, "absoluteNumber").value_or(0));
      send_json(client, 200,
                app->start_permanent_download(
                    id, magnet, extract_json_string(body, "torrentFile"),
                    idx.has_value() ? std::optional<int>(static_cast<int>(*idx)) : std::nullopt, wanted,
                    extract_json_string(body, "blockedExtensions"), seeding, ratio, seed_min));
    } else if (path.rfind("/download/", 0) == 0) {
      auto rest = path.substr(10);
      auto slash = rest.find('/');
      std::string id = slash == std::string::npos ? rest : rest.substr(0, slash);
      std::string sub = slash == std::string::npos ? "" : rest.substr(slash);

      if (method == "GET" && sub == "/status") {
        send_json(client, 200, app->get_download_status(id));
      } else if (method == "POST" && sub == "/cancel") {
        bool del = extract_json_bool(body, "deleteFiles", true);
        using Deletion = TorrentEngineApp::Deletion;
        const Deletion deletion = app->cancel_download(id, del);
        send_json(client, 200, std::string("{\"cancelled\":true,\"deletesFiles\":") +
                                   (del && deletion != Deletion::not_mine ? "true" : "false") + ",\"waitsForTorrent\":" +
                                   (del && deletion == Deletion::with_torrent ? "true" : "false") + "}");
      } else if (method == "POST" && sub == "/stop-seeding") {
        send_json(client, 200, app->stop_seeding(id));
      } else if (method == "POST" && sub == "/pause") {
        send_json(client, 200, app->pause_download(id));
      } else if (method == "POST" && sub == "/resume") {
        send_json(client, 200, app->resume_download(id));
      } else {
        send_json(client, 404, "{\"error\":\"not_found\"}");
      }
    } else {
      send_json(client, 404, "{\"error\":\"not_found\"}");
    }
  } catch (const NotFoundError& ex) {
    send_json(client, 404, "{\"error\":\"" + json_escape(ex.what()) + "\"}");
  } catch (const std::exception& ex) {
    send_json(client, 500, "{\"error\":\"" + json_escape(ex.what()) + "\"}");
  }

  close_socket(client);
}

// The requests being answered, so that the engine only ends once none uses it.
static std::mutex g_clients_mu;
static std::condition_variable g_clients_cv;
static std::set<socket_t> g_clients;

static void run_client(socket_t client, TorrentEngineApp* app, std::string token) {
  handle_client(client, app, token);
  std::lock_guard<std::mutex> lock(g_clients_mu);
  g_clients.erase(client);
  g_clients_cv.notify_all();
}

// The app closed (or fell): its end of this pipe closed with it, and the engine saves and leaves
// instead of going on by itself, sharing the downloads folder with the next one.
static void exit_with_parent() {
  char buf[64];
  while (std::fread(buf, 1, sizeof(buf), stdin) > 0) {
  }
  g_running.store(false);
}

// The arguments in UTF-8: the ones main gets lose the letters outside the computer's code page.
static std::vector<std::string> utf8_arguments(int argc, char** argv) {
  std::vector<std::string> out;
#ifdef _WIN32
  int count = 0;
  LPWSTR* wide = CommandLineToArgvW(GetCommandLineW(), &count);
  if (wide) {
    for (int i = 0; i < count; ++i) out.push_back(fs::path(wide[i]).u8string());
    LocalFree(wide);
    return out;
  }
#endif
  for (int i = 0; i < argc; ++i) out.emplace_back(argv[i]);
  return out;
}

int main(int argc, char** argv) {
  int port = 0;
  std::string token;
  fs::path stream_dir = fs::temp_directory_path() / "anisync-torrent-stream";
  fs::path downloads_dir = fs::current_path() / ".anisync-downloads" / "torrents";
  int idle_timeout_sec = 45;
  bool discovery = true;
  bool with_parent = false;
  int lock_wait_sec = 15;

  const std::vector<std::string> args = utf8_arguments(argc, argv);
  const int num_args = static_cast<int>(args.size());
  for (int i = 1; i < num_args; ++i) {
    const std::string& arg = args[i];
    if (arg == "--version") {
      std::cout << "anisync-torrent-engine libtorrent-rasterbar/" << LIBTORRENT_VERSION << "\n";
      return 0;
    } else if (arg == "--port" && i + 1 < num_args) {
      port = std::stoi(args[++i]);
    } else if (arg == "--token" && i + 1 < num_args) {
      token = args[++i];
    } else if (arg == "--stream-cache-dir" && i + 1 < num_args) {
      stream_dir = utf8_path(args[++i]);
    } else if (arg == "--downloads-dir" && i + 1 < num_args) {
      downloads_dir = utf8_path(args[++i]);
    } else if (arg == "--idle-timeout-sec" && i + 1 < num_args) {
      idle_timeout_sec = std::stoi(args[++i]);
    } else if (arg == "--lock-wait-sec" && i + 1 < num_args) {
      lock_wait_sec = std::stoi(args[++i]);
    } else if (arg == "--no-discovery") {
      discovery = false;
    } else if (arg == "--exit-with-parent") {
      with_parent = true;
    }
  }

  std::signal(SIGINT, handle_signal);
  std::signal(SIGTERM, handle_signal);

#ifdef _WIN32
  WSADATA wsa;
  if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
    std::cerr << "WSAStartup failed\n";
    return 1;
  }
#endif

  // Declared before the engine, so that it is released only after everything was saved.
  DownloadsFolderLock folder_lock;
  if (!folder_lock.acquire(fs::absolute(downloads_dir), lock_wait_sec)) {
    std::cerr << "Outro Anisync aberto já está usando esta pasta de downloads.\n";
    return 3;
  }

  TorrentEngineApp app(fs::absolute(stream_dir), fs::absolute(downloads_dir), idle_timeout_sec, discovery);
  if (with_parent) std::thread(exit_with_parent).detach();

  socket_t server_sock = socket(AF_INET, SOCK_STREAM, 0);
  if (server_sock == INVALID_SOCK) {
    std::cerr << "Failed to create loopback socket\n";
    return 1;
  }

  int opt = 1;
  setsockopt(server_sock, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&opt), sizeof(opt));

  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(static_cast<uint16_t>(port));
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);

  if (bind(server_sock, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0 ||
      listen(server_sock, 32) != 0) {
    std::cerr << "Failed to bind loopback port\n";
    close_socket(server_sock);
    return 1;
  }

  sockaddr_in bound{};
  socklen_t bound_len = sizeof(bound);
  getsockname(server_sock, reinterpret_cast<sockaddr*>(&bound), &bound_len);
  const int actual_port = ntohs(bound.sin_port);

  std::cout << "{\"ready\":true,\"port\":" << actual_port
            << ",\"libtorrentVersion\":\"" << LIBTORRENT_VERSION << "\"}" << std::endl;

  while (g_running.load()) {
    fd_set rfds;
    FD_ZERO(&rfds);
    FD_SET(server_sock, &rfds);
    timeval tv{0, 250000};
    int sel = select(static_cast<int>(server_sock) + 1, &rfds, nullptr, nullptr, &tv);
    if (sel > 0 && FD_ISSET(server_sock, &rfds)) {
      socket_t client = accept(server_sock, nullptr, nullptr);
      if (client != INVALID_SOCK) {
        {
          std::lock_guard<std::mutex> lock(g_clients_mu);
          g_clients.insert(client);
        }
        std::thread(run_client, client, &app, token).detach();
      }
    }
  }

  close_socket(server_sock);
  app.stop_all_streams();
  {
    // A paused player leaves its request waiting to send: closing the connection ends it.
    std::unique_lock<std::mutex> lock(g_clients_mu);
    for (const socket_t client : g_clients) shutdown(client, 2);
    g_clients_cv.wait_for(lock, std::chrono::seconds(5), []() { return g_clients.empty(); });
  }
  return 0;
}
