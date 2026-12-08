import Foundation
import AVFoundation
import Capacitor
import MediaPlayer
import UIKit

/// Sleep: rain all night (two players crossfading at random points, so it never audibly repeats),
/// an optional recitation first, gentle fades, and overnight listening that keeps short clips of snoring or talking.
/// Everything keeps running with the screen locked (the app's background audio mode).
@objc(FofSleepPlugin)
public class FofSleepPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "FofSleepPlugin"
    public let jsName = "FofSleep"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "rain", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "rainStop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVolume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cache", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "micPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "nights", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "upload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeNight", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dim", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "haptic", returnType: CAPPluginReturnPromise),
    ]

    // MARK: files
    private let fm = FileManager.default
    private lazy var soundsDir: URL = { let u = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("sleep-sounds"); try? fm.createDirectory(at: u, withIntermediateDirectories: true); return u }()
    private lazy var nightsDir: URL = { let u = fm.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("sleep"); try? fm.createDirectory(at: u, withIntermediateDirectories: true); return u }()

    /// The rain file on the phone, downloaded once.
    private func local(_ url: URL, done: @escaping (URL?) -> Void) {
        let dest = soundsDir.appendingPathComponent(url.lastPathComponent)
        if fm.fileExists(atPath: dest.path) { return done(dest) }
        URLSession.shared.downloadTask(with: url) { tmp, resp, _ in
            guard let tmp = tmp, (resp as? HTTPURLResponse)?.statusCode ?? 200 < 400 else { return done(nil) }
            try? self.fm.removeItem(at: dest); try? self.fm.moveItem(at: tmp, to: dest); done(self.fm.fileExists(atPath: dest.path) ? dest : nil)
        }.resume()
    }
    @objc func cache(_ call: CAPPluginCall) {
        let urls = (call.getArray("urls", String.self) ?? []).compactMap(URL.init(string:))
        let g = DispatchGroup(); var ok = 0
        for u in urls { g.enter(); local(u) { if $0 != nil { ok += 1 }; g.leave() } }
        g.notify(queue: .main) { call.resolve(["cached": ok]) }
    }

    // MARK: rain (two players, crossfading at random points)
    private var rainFile: URL?
    private var players: [AVAudioPlayer] = []
    private var current = 0
    private var rainVol: Float = 0.6
    private var rainTimer: Timer?
    private let xfade: TimeInterval = 10

    private func startRain(_ file: URL, volume: Float, fadeIn: TimeInterval) {
        stopRainNow()
        rainFile = file; rainVol = volume
        guard let a = try? AVAudioPlayer(contentsOf: file), let b = try? AVAudioPlayer(contentsOf: file) else { return }
        players = [a, b]; current = 0
        for p in players { p.isMeteringEnabled = true; p.prepareToPlay() }
        a.currentTime = randomStart(a); a.volume = 0; a.play(); a.setVolume(volume, fadeDuration: fadeIn)
        rainTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.tick() }
    }
    private func randomStart(_ p: AVAudioPlayer) -> TimeInterval { p.duration > 120 ? Double.random(in: 0...(p.duration - 90)) : 0 }
    private func tick() {
        guard players.count == 2 else { return }
        let p = players[current]
        p.updateMeters(); playLevel = p.averagePower(forChannel: 0)
        if p.isPlaying && p.duration - p.currentTime < xfade + 1 {
            let n = players[1 - current]
            n.currentTime = randomStart(n); n.volume = 0; n.play(); n.setVolume(rainVol, fadeDuration: xfade)
            p.setVolume(0, fadeDuration: xfade)
            let old = p; DispatchQueue.main.asyncAfter(deadline: .now() + xfade + 0.5) { [weak self] in guard let self = self, self.players.count == 2, old !== self.players[self.current] else { return }; old.stop() }
            current = 1 - current
        }
        if let s = session, s.stopRainAt > 0, !s.rainFading, Date().timeIntervalSince1970 >= s.stopRainAt - s.fadeOut {
            session?.rainFading = true
            for q in players where q.isPlaying { q.setVolume(0, fadeDuration: s.fadeOut) }
            DispatchQueue.main.asyncAfter(deadline: .now() + s.fadeOut + 1) { [weak self] in self?.stopRainNow() }
        }
        if let s = session, s.wakeAt > 0, Date().timeIntervalSince1970 >= s.wakeAt { finishSession() }
    }
    private func stopRainNow() {
        rainTimer?.invalidate(); rainTimer = nil
        for p in players { p.stop() }
        players = []
    }
    private func fadeRain(to v: Float, over t: TimeInterval) { rainVol = v; for p in players where p.isPlaying { p.setVolume(v, fadeDuration: t) } }

    @objc func rain(_ call: CAPPluginCall) {   // rain underneath the Quran (no recording)
        guard let s = call.getString("url"), let u = URL(string: s) else { return call.reject("bad url") }
        let v = Float(call.getDouble("volume") ?? 0.2)
        local(u) { f in DispatchQueue.main.async {
            guard let f = f else { return call.reject("download failed") }
            if self.rainFile == f && !self.players.isEmpty { self.fadeRain(to: v, over: 1.5); return call.resolve() }
            try? AVAudioSession.sharedInstance().setActive(true)
            self.startRain(f, volume: v, fadeIn: 4); call.resolve()
        } }
    }
    @objc func rainStop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.session != nil { return call.resolve() }   // a sleep session owns the rain
            for p in self.players where p.isPlaying { p.setVolume(0, fadeDuration: 2) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.2) { if self.session == nil { self.stopRainNow() } }
            call.resolve()
        }
    }
    @objc func setVolume(_ call: CAPPluginCall) {
        let v = Float(call.getDouble("volume") ?? 0.6)
        DispatchQueue.main.async { self.fadeRain(to: v, over: 0.4); call.resolve() }
    }

    // MARK: a night
    final class Session {
        var id = "", sound = "", title = "", start = Date(), wakeAt: TimeInterval = 0, stopRainAt: TimeInterval = 0, fadeOut: TimeInterval = 900
        var record = false, rainFading = false, volume: Float = 0.6
        var clips: [[String: Any]] = []
        var activity = [Double](repeating: 0, count: 0)   // seconds of sound per 10 minutes
    }
    private var session: Session?
    private var windDown: AVPlayer?
    private var windObs: NSObjectProtocol?

    @objc func start(_ call: CAPPluginCall) {
        guard let s = call.getString("url"), let u = URL(string: s) else { return call.reject("bad url") }
        let ss = Session()
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd-HHmm"; f.locale = Locale(identifier: "en_US_POSIX")
        ss.id = f.string(from: Date()); ss.sound = call.getString("sound") ?? ""; ss.title = call.getString("title") ?? "Rain"
        ss.wakeAt = (call.getDouble("wakeAt") ?? 0) / 1000; ss.stopRainAt = (call.getDouble("stopRainAt") ?? 0) / 1000
        ss.fadeOut = call.getDouble("fadeOutSeconds") ?? 900; ss.record = call.getBool("record") ?? false; ss.volume = Float(call.getDouble("volume") ?? 0.6)
        let wind = call.getString("windDownUrl").flatMap(URL.init(string:)); let under = call.getBool("rainUnder") ?? false
        local(u) { file in DispatchQueue.main.async {
            guard let file = file else { return call.reject("The rain sound didn't download. Check your connection and try again.") }
            self.finishSession(quiet: true)
            let a = AVAudioSession.sharedInstance()
            do {
                if ss.record { try a.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothA2DP]) }
                try a.setActive(true)
            } catch { return call.reject("Couldn't start audio: \(error.localizedDescription)") }
            self.session = ss
            try? self.fm.createDirectory(at: self.nightsDir.appendingPathComponent(ss.id), withIntermediateDirectories: true)
            if let w = wind {
                let p = AVPlayer(url: w); self.windDown = p
                if under { self.startRain(file, volume: ss.volume * 0.3, fadeIn: 6) }
                self.windObs = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: p.currentItem, queue: .main) { [weak self] _ in
                    guard let self = self, self.session === ss else { return }
                    self.windDown = nil
                    if self.players.isEmpty { self.startRain(file, volume: ss.volume, fadeIn: 30) } else { self.fadeRain(to: ss.volume, over: 20) }
                }
                p.play()
            } else { self.startRain(file, volume: ss.volume, fadeIn: 30) }
            if ss.record { self.startListening() }
            self.nowPlaying(ss)
            self.save()
            call.resolve(["id": ss.id, "recording": self.engine?.isRunning ?? false])
        } }
    }
    @objc func stop(_ call: CAPPluginCall) { DispatchQueue.main.async { call.resolve(self.finishSession()) } }
    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let s = self.session else { return call.resolve(["active": false, "rain": !self.players.isEmpty]) }
            call.resolve(["active": true, "id": s.id, "sound": s.sound, "start": s.start.timeIntervalSince1970 * 1000, "wakeAt": s.wakeAt * 1000,
                          "recording": self.engine?.isRunning ?? false, "clips": s.clips.count, "windDown": self.windDown != nil, "rain": !self.players.isEmpty])
        }
    }
    @discardableResult private func finishSession(quiet: Bool = false) -> [String: Any] {
        guard let s = session else { return ["active": false] }
        stopListening()
        windDown?.pause(); windDown = nil
        if let o = windObs { NotificationCenter.default.removeObserver(o); windObs = nil }
        for p in players where p.isPlaying { p.setVolume(0, fadeDuration: quiet ? 0.5 : 3) }
        DispatchQueue.main.asyncAfter(deadline: .now() + (quiet ? 0.6 : 3.2)) { [weak self] in if self?.session == nil { self?.stopRainNow() } }
        let out = save(end: Date())
        session = nil
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, policy: .longFormAudio)
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        dim(false)
        return out
    }
    @discardableResult private func save(end: Date? = nil) -> [String: Any] {
        guard let s = session else { return [:] }
        var o: [String: Any] = ["id": s.id, "sound": s.sound, "title": s.title, "start": s.start.timeIntervalSince1970 * 1000,
                                "clips": s.clips, "activity": s.activity, "recorded": s.record]
        if let e = end { o["end"] = e.timeIntervalSince1970 * 1000 }
        if let d = try? JSONSerialization.data(withJSONObject: o) { try? d.write(to: nightsDir.appendingPathComponent(s.id).appendingPathComponent("night.json")) }
        return o
    }
    private func nowPlaying(_ s: Session) {
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [MPMediaItemPropertyTitle: s.title, MPMediaItemPropertyArtist: s.record ? "Sleep · Recording" : "Sleep",
                                                           MPNowPlayingInfoPropertyPlaybackRate: 1.0]
    }

    // MARK: listening
    private var engine: AVAudioEngine?
    private let q = DispatchQueue(label: "fof.sleep.listen")
    private var playLevel: Float = -60          // how loud the rain itself is right now (so thunder in the rain isn't taken for you)
    private var lastPlayLevels: [Float] = []
    private var floorLow: Float = -60, floorMid: Float = -60
    private var preroll: [AVAudioPCMBuffer] = []
    private var hot = 0, quietFor: Double = 0
    private var event: (file: AVAudioFile, url: URL, at: Date, dur: Double, loud: Double, lowSum: Double, n: Int, bursts: [Double], wasLoud: Bool, peak: Float)?
    private var lpState: Float = 0

    private func startListening() {
        let e = AVAudioEngine(); let input = e.inputNode
        let fmt = input.outputFormat(forBus: 0)
        guard fmt.sampleRate > 0 else { return }
        floorLow = -60; floorMid = -60; preroll = []; hot = 0; event = nil
        input.installTap(onBus: 0, bufferSize: 4096, format: fmt) { [weak self] buf, _ in
            guard let self = self, let copy = self.copy(buf) else { return }
            self.q.async { self.analyze(copy) }
        }
        do { e.prepare(); try e.start(); engine = e } catch { input.removeTap(onBus: 0) }
    }
    private func stopListening() {
        engine?.inputNode.removeTap(onBus: 0); engine?.stop(); engine = nil
        q.sync { self.closeEvent() }
    }
    private func copy(_ b: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        guard let c = AVAudioPCMBuffer(pcmFormat: b.format, frameCapacity: b.frameLength), let s = b.floatChannelData, let d = c.floatChannelData else { return nil }
        c.frameLength = b.frameLength
        for ch in 0..<Int(b.format.channelCount) { d[ch].update(from: s[ch], count: Int(b.frameLength)) }
        return c
    }
    private func analyze(_ b: AVAudioPCMBuffer) {
        guard let x = b.floatChannelData?[0], let s = session else { return }
        let n = Int(b.frameLength), sr = Float(b.format.sampleRate), secs = Double(n) / Double(sr)
        let a = 1 - exp(-2 * Float.pi * 450 / sr)     // simple low band (snoring lives here)
        var tot: Float = 0, low: Float = 0, peak: Float = 0
        for i in 0..<n { let v = x[i]; lpState += a * (v - lpState); tot += v * v; low += lpState * lpState; peak = max(peak, abs(v)) }
        let dbAll = 10 * log10(tot / Float(n) + 1e-12), dbLow = 10 * log10(low / Float(n) + 1e-12)
        let dbMid = 10 * log10(max(tot - low, 0) / Float(n) + 1e-12)
        // the room's usual sound (rain included) drifts slowly; anything well above it is an event
        func follow(_ f: inout Float, _ v: Float) { f = v < f ? f + 0.2 * (v - f) : f + 0.004 * (v - f) }
        follow(&floorLow, dbLow); follow(&floorMid, dbMid)
        lastPlayLevels.append(playLevel); if lastPlayLevels.count > 30 { lastPlayLevels.removeFirst() }
        let rainJump = (lastPlayLevels.max() ?? -60) - (lastPlayLevels.min() ?? -60) > 6     // thunder in the recording itself
        let loud = !rainJump && (dbLow > floorLow + 9 || dbMid > floorMid + 9)
        if event == nil {
            preroll.append(b); if preroll.count > Int(3.0 / secs) { preroll.removeFirst() }
            hot = loud ? hot + 1 : 0
            if hot >= 3 && s.clips.count < 80 { openEvent(b.format) }
        } else if var ev = event {
            try? ev.file.write(from: mono(b, ev.file.processingFormat) ?? b)
            ev.dur += secs; ev.n += 1; ev.lowSum += Double(low / max(tot, 1e-12)); ev.peak = max(ev.peak, 20 * log10(peak + 1e-9))
            if loud { ev.loud += secs; quietFor = 0; if !ev.wasLoud { ev.bursts.append(ev.dur) } } else { quietFor += secs }
            ev.wasLoud = loud
            event = ev
            if quietFor > 2.5 || ev.dur > 60 { closeEvent() }
        }
        _ = dbAll
    }
    private func openEvent(_ fmt: AVAudioFormat) {
        guard let s = session else { return }
        let name = "clip-\(s.clips.count + 1).m4a"
        let url = nightsDir.appendingPathComponent(s.id).appendingPathComponent(name)
        let settings: [String: Any] = [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: fmt.sampleRate, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 48000]
        guard let f = try? AVAudioFile(forWriting: url, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false) else { return }
        let pre = Double(preroll.reduce(0) { $0 + Int($1.frameLength) }) / fmt.sampleRate
        for p in preroll { try? f.write(from: mono(p, f.processingFormat) ?? p) }
        preroll = []; quietFor = 0
        event = (f, url, Date().addingTimeInterval(-pre), pre, 0, 0, 0, [], false, -60)
    }
    private func mono(_ b: AVAudioPCMBuffer, _ fmt: AVAudioFormat) -> AVAudioPCMBuffer? {
        if b.format.channelCount == fmt.channelCount { return b }
        guard let c = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: b.frameLength), let s = b.floatChannelData, let d = c.floatChannelData else { return nil }
        c.frameLength = b.frameLength; d[0].update(from: s[0], count: Int(b.frameLength)); return c
    }
    private func closeEvent() {
        guard let ev = event else { return }
        event = nil; hot = 0
        guard ev.loud >= 0.6, let s = session else { try? fm.removeItem(at: ev.url); return }
        let lowShare = ev.n > 0 ? ev.lowSum / Double(ev.n) : 0
        var gaps: [Double] = []; for i in 1..<max(ev.bursts.count, 1) where i < ev.bursts.count { gaps.append(ev.bursts[i] - ev.bursts[i - 1]) }
        let rhythmic = gaps.count >= 1 && gaps.allSatisfy { $0 > 1.8 && $0 < 8 }
        let kind = (rhythmic && lowShare > 0.45) ? "Snoring" : (lowShare < 0.4 && ev.loud >= 1 ? "Talking" : "Sound")
        let clip: [String: Any] = ["file": ev.url.lastPathComponent, "at": ev.at.timeIntervalSince1970 * 1000, "dur": round(ev.dur * 10) / 10, "kind": kind, "peak": Double(ev.peak)]
        DispatchQueue.main.async {
            guard self.session === s else { return }
            s.clips.append(clip)
            let slot = Int(ev.at.timeIntervalSince(s.start) / 600)
            if slot >= 0 { if s.activity.count <= slot { s.activity += [Double](repeating: 0, count: slot - s.activity.count + 1) }; s.activity[slot] += ev.loud }
            self.save()
            self.notifyListeners("clip", data: clip)
        }
    }

    // MARK: nights on the phone, and sending them to the cloud
    @objc func nights(_ call: CAPPluginCall) {
        let dirs = (try? fm.contentsOfDirectory(at: nightsDir, includingPropertiesForKeys: nil)) ?? []
        var out: [[String: Any]] = []
        for d in dirs.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
            guard let data = try? Data(contentsOf: d.appendingPathComponent("night.json")), var o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
            if let s = session, s.id == o["id"] as? String { o["active"] = true }
            o["dir"] = d.path; out.append(o)
        }
        call.resolve(["nights": out])
    }
    @objc func upload(_ call: CAPPluginCall) {
        guard let p = call.getString("path"), let s = call.getString("url"), let u = URL(string: s) else { return call.reject("bad args") }
        var r = URLRequest(url: u); r.httpMethod = "PUT"
        r.setValue("Bearer " + (call.getString("token") ?? ""), forHTTPHeaderField: "Authorization")
        r.setValue(call.getString("type") ?? "audio/mp4", forHTTPHeaderField: "Content-Type")
        URLSession.shared.uploadTask(with: r, fromFile: URL(fileURLWithPath: p)) { _, resp, err in
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if code >= 200 && code < 300 { call.resolve(["ok": true]) } else { call.reject(err?.localizedDescription ?? "upload failed (\(code))") }
        }.resume()
    }
    @objc func removeNight(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), !id.contains("/"), !id.contains("..") else { return call.reject("bad id") }
        try? fm.removeItem(at: nightsDir.appendingPathComponent(id)); call.resolve()
    }

    // MARK: small touches
    private var savedBrightness: CGFloat?
    private func dim(_ on: Bool) {
        DispatchQueue.main.async {
            if on { if self.savedBrightness == nil { self.savedBrightness = UIScreen.main.brightness }; UIScreen.main.brightness = 0.02 }
            else if let b = self.savedBrightness { UIScreen.main.brightness = b; self.savedBrightness = nil }
        }
    }
    @objc func dim(_ call: CAPPluginCall) { dim(call.getBool("on") ?? true); call.resolve() }
    @objc func haptic(_ call: CAPPluginCall) {
        DispatchQueue.main.async { let g = UIImpactFeedbackGenerator(style: .soft); g.prepare(); g.impactOccurred(intensity: 0.8); call.resolve() }
    }
    @objc func micPermission(_ call: CAPPluginCall) {
        if #available(iOS 17.0, *) { AVAudioApplication.requestRecordPermission { ok in call.resolve(["granted": ok]) } }
        else { AVAudioSession.sharedInstance().requestRecordPermission { ok in call.resolve(["granted": ok]) } }
    }

    public override func load() {
        NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
            guard let self = self, self.session != nil || !self.players.isEmpty,
                  let t = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init), t == .ended else { return }
            // after a call or alarm, carry on: rain back on, listening back on
            try? AVAudioSession.sharedInstance().setActive(true)
            for p in self.players where p.volume > 0 { p.play() }
            if let s = self.session, s.record, !(self.engine?.isRunning ?? false) { self.engine = nil; self.startListening() }
        }
    }
}
