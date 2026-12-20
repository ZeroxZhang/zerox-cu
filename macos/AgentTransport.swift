import Foundation
import CryptoKit
import Darwin

// 同一个 App 的两个入口经私有 Unix socket 通信。MCP 端不接触偏好、钥匙串或模型环境。
// 按可执行文件路径隔离并排安装的版本，不能只用旧版也在使用的 Bundle ID 查找。
final class AgentTransport {
    private static let executable = (Bundle.main.executableURL ?? URL(fileURLWithPath: CommandLine.arguments[0]))
        .resolvingSymlinksInPath().path
    private static let directory: String = {
        let key = SHA256.hash(data: Data(executable.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
        return "/private/tmp/zerox-cu.\(geteuid()).\(key)"
    }()
    private static let path = directory + "/agent.sock"
    private var lockFile: Int32 = -1
    private var listener: Int32 = -1
    private let readers = DispatchQueue(label: "zerox-cu.ipc", attributes: .concurrent)
    private let slots = DispatchSemaphore(value: 16)

    private static func checkDirectory() throws {
        guard mkdir(directory, 0o700) == 0 || errno == EEXIST else { throw AgentError.disconnected }
        var st = stat()
        guard lstat(directory, &st) == 0, st.st_uid == geteuid(),
              st.st_mode & S_IFMT == S_IFDIR, st.st_mode & 0o077 == 0 else { throw AgentError.disconnected }
    }

    private static func address(_ body: (UnsafePointer<sockaddr>, socklen_t) -> Int32) -> Int32 {
        var addr = sockaddr_un()
        let bytes = path.utf8CString
        guard bytes.count <= MemoryLayout.size(ofValue: addr.sun_path) else { return -1 }
        addr.sun_family = sa_family_t(AF_UNIX)
        addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        withUnsafeMutableBytes(of: &addr.sun_path) { $0.copyBytes(from: bytes.map { UInt8(bitPattern: $0) }) }
        return withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { body($0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
    }

    private static func configure(_ fd: Int32) throws {
        var timeout = timeval(tv_sec: 5, tv_usec: 0)
        var on: Int32 = 1
        let size = socklen_t(MemoryLayout<timeval>.size)
        guard fd >= 0, fcntl(fd, F_SETFD, FD_CLOEXEC) == 0,
              setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, 4) == 0,
              setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, size) == 0,
              setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, size) == 0 else { throw AgentError.disconnected }
    }

    private static func verify(_ fd: Int32) throws {
        var uid: uid_t = 0, gid: gid_t = 0
        var pid: pid_t = 0
        var length = socklen_t(MemoryLayout<pid_t>.size)
        var bytes = [CChar](repeating: 0, count: 4096)
        guard getpeereid(fd, &uid, &gid) == 0, uid == geteuid(),
              getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &pid, &length) == 0, pid > 0,
              proc_pidpath(pid, &bytes, UInt32(bytes.count)) > 0,
              URL(fileURLWithPath: String(cString: bytes)).resolvingSymlinksInPath().path == executable else {
            throw AgentError("untrusted_peer", "无法核对本机 App 身份，请检查运行的版本。")
        }
    }

    private static func send(_ obj: AgentObject, to fd: Int32) throws {
        var data = try JSONSerialization.data(withJSONObject: obj, options: [.withoutEscapingSlashes])
        guard data.count <= 512000 else { throw AgentError.invalid }
        data.append(10)
        try data.withUnsafeBytes { bytes in
            var offset = 0
            while offset < bytes.count {
                let n = Darwin.write(fd, bytes.baseAddress!.advanced(by: offset), bytes.count - offset)
                if n < 0 && errno == EINTR { continue }
                guard n > 0 else { throw AgentError.disconnected }
                offset += n
            }
        }
    }

    private static func receive(_ fd: Int32, max: Int) throws -> AgentObject {
        var data = Data()
        var bytes = [UInt8](repeating: 0, count: 8192)
        while data.count < max {
            let n = Darwin.read(fd, &bytes, bytes.count)
            if n < 0 && errno == EINTR { continue }
            guard n > 0, data.count + n <= max else { throw AgentError.disconnected }
            data.append(contentsOf: bytes.prefix(n))
            if bytes[n - 1] == 10 {
                guard let obj = try JSONSerialization.jsonObject(with: data) as? AgentObject else { throw AgentError.invalid }
                return obj
            }
        }
        throw AgentError.invalid
    }

    func start(handler: @escaping (AgentObject) -> AgentObject) throws {
        try Self.checkDirectory()
        lockFile = open(Self.directory + "/lock", O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard lockFile >= 0, flock(lockFile, LOCK_EX | LOCK_NB) == 0 else {
            throw AgentError("already_open", "这份 App 已有实例在运行。")
        }
        listener = socket(AF_UNIX, SOCK_STREAM, 0)
        guard listener >= 0, fcntl(listener, F_SETFD, FD_CLOEXEC) == 0 else { throw AgentError.disconnected }
        var st = stat()
        if lstat(Self.path, &st) == 0 {
            guard st.st_mode & S_IFMT == S_IFSOCK, st.st_uid == geteuid(), unlink(Self.path) == 0 else {
                throw AgentError.disconnected
            }
        }
        guard Self.address({ Darwin.bind(listener, $0, $1) }) == 0,
              chmod(Self.path, 0o600) == 0, listen(listener, 16) == 0 else { throw AgentError.disconnected }
        let server = listener
        DispatchQueue.global(qos: .userInitiated).async { [slots, readers] in
            while true {
                let fd = accept(server, nil, nil)
                if fd < 0 && errno == EINTR { continue }
                guard fd >= 0 else { break }
                guard slots.wait(timeout: .now()) == .success else { close(fd); continue }
                readers.async {
                    defer { close(fd); slots.signal() }
                    do {
                        try Self.configure(fd)
                        try Self.verify(fd)
                        let request = try Self.receive(fd, max: 65536)
                        let response = DispatchQueue.main.sync { handler(request) }
                        try Self.send(response, to: fd)
                    } catch { /* 无法核对对端或数据不完整，不启动任务。 */ }
                }
            }
        }
    }

    func stop() {
        if listener >= 0 {
            shutdown(listener, SHUT_RDWR)
            close(listener)
            listener = -1
            unlink(Self.path)
        }
        if lockFile >= 0 { close(lockFile); lockFile = -1 }
    }

    // 只在首次检查状态时唤起当前可执行文件所属的 App。传输异常后不自动重发任务。
    static func request(_ message: AgentObject, launch: Bool = false) throws -> AgentObject {
        try checkDirectory()
        for attempt in 0...80 {
            let fd = socket(AF_UNIX, SOCK_STREAM, 0)
            defer { if fd >= 0 { close(fd) } }
            try configure(fd)
            if address({ connect(fd, $0, $1) }) == 0 {
                try verify(fd)
                var local = message
                local["pairing"] = ProcessInfo.processInfo.environment["ZEROX_CU_PAIRING"]
                try send(local, to: fd)
                return try receive(fd, max: 512001)
            }
            guard launch, errno == ENOENT || errno == ECONNREFUSED,
                  Bundle.main.bundleURL.pathExtension == "app" else { throw AgentError.disconnected }
            if attempt == 0 {
                let app = Process()
                app.executableURL = URL(fileURLWithPath: "/usr/bin/open")
                app.arguments = ["-g", "-n", Bundle.main.bundlePath]
                app.environment = ["PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
                                   "HOME": FileManager.default.homeDirectoryForCurrentUser.path]
                app.standardInput = FileHandle.nullDevice
                app.standardOutput = FileHandle.nullDevice
                app.standardError = FileHandle.nullDevice
                try app.run()
            }
            Thread.sleep(forTimeInterval: 0.1)
        }
        throw AgentError.disconnected
    }
}
