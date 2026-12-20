import AppKit
import ApplicationServices
import ImageIO
import UniformTypeIdentifiers

// 这个辅助程序不启动应用、不请求新增授权，也不发送键鼠事件。
let args = Array(CommandLine.arguments.dropFirst())
if args.count == 2 && args[0] == "resolve" && ["http", "https"].contains(args[1]) {
    let probe = URL(string: args[1] + "://example.com/")!
    guard let app = NSWorkspace.shared.urlForApplication(toOpen: probe),
          let identifier = Bundle(url: app)?.bundleIdentifier else { exit(3) }
    let pids = NSRunningApplication.runningApplications(withBundleIdentifier: identifier)
        .filter { !$0.isTerminated && $0.bundleURL?.resolvingSymlinksInPath() == app.resolvingSymlinksInPath() }
        .map { Int($0.processIdentifier) }
    let data: [String: Any] = ["bundle": identifier, "name": app.deletingPathExtension().lastPathComponent,
        "pids": pids, "scheme": args[1]]
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: data))
} else if args.count == 2 && args[0] == "chrome-role" {
    // Chrome 可能只发布浏览器外壳。读应用的 AXRole 让浏览器识别辅助功能客户端。
    // 不修改 AX 开关，不枚举窗口，也不以这次探测替代原窗口的网页核验。
    guard let pid = pid_t(args[1]), pid > 0,
          let app = NSRunningApplication(processIdentifier: pid),
          app.bundleIdentifier == "com.google.Chrome", !app.isTerminated, AXIsProcessTrusted() else { exit(3) }
    let application = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(application, 0.6)
    var role: CFTypeRef?
    guard AXUIElementCopyAttributeValue(application, kAXRoleAttribute as CFString, &role) == .success,
          role as? String == "AXApplication" else { exit(4) }
} else if args == ["handlers"] {
    // 桌面任务可能按名称或路径启动浏览器。只在本机比对同时注册 HTTP 和 HTTPS 的应用。
    let urls = ["http", "https"].map { scheme in
        Set(NSWorkspace.shared.urlsForApplications(toOpen: URL(string: scheme + "://example.com/")!))
    }
    let handlers = urls[0].intersection(urls[1]).flatMap { app -> [String] in
        guard let bundle = Bundle(url: app), let identifier = bundle.bundleIdentifier else { return [] }
        return [identifier, app.deletingPathExtension().lastPathComponent,
                bundle.object(forInfoDictionaryKey: "CFBundleName") as? String,
                bundle.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String].compactMap { $0 }
    }
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: Array(Set(handlers))))
} else if args.count == 7 && args[0] == "crop" {
    let values = args.dropFirst().compactMap(Int.init)
    guard values.count == 6 else { exit(4) }
    let bytes = FileHandle.standardInput.readDataToEndOfFile()
    guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
          let frame = CGImageSourceCreateImageAtIndex(source, 0, nil),
          frame.width == values[0], frame.height == values[1],
          values[2] >= 0, values[3] >= 0, values[4] > 0, values[5] > 0,
          values[2] + values[4] <= frame.width, values[3] + values[5] <= frame.height,
          let cropped = frame.cropping(to: CGRect(x: values[2], y: values[3], width: values[4], height: values[5]))
    else { exit(5) }
    let output = NSMutableData()
    guard let sink = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil) else { exit(6) }
    CGImageDestinationAddImage(sink, cropped, [kCGImageDestinationLossyCompressionQuality: 0.89] as CFDictionary)
    guard CGImageDestinationFinalize(sink) else { exit(7) }
    FileHandle.standardOutput.write(output as Data)
} else { exit(2) }
