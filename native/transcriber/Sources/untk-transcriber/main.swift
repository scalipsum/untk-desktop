import Foundation

signal(SIGPIPE, SIG_IGN)
signal(SIGTERM, SIG_IGN)
signal(SIGINT, SIG_IGN)

let controller = Controller()

let lines = AsyncStream<String> { continuation in
	let thread = Thread {
		while let line = readLine(strippingNewline: true) {
			continuation.yield(line)
		}
		continuation.finish()
	}
	thread.start()
}

func terminate() async {
	await controller.shutdown()
	exit(0)
}

var signalSources: [DispatchSourceSignal] = []
for sig in [SIGTERM, SIGINT] {
	let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
	source.setEventHandler { Task { await terminate() } }
	source.resume()
	signalSources.append(source)
}

Task {
	Output.emit("ready", ["version": 1, "pid": Int(getpid())])
	for await line in lines {
		await controller.handle(line: line)
	}
	await terminate()
}

dispatchMain()
