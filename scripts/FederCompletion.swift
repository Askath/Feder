import Foundation
import FoundationModels

private struct Command: Decodable {
  let inline: Bool?
  let id: Int?
  let instructions: String?
  let prompt: String?
}

private struct Snapshot: Encodable {
  let id: Int
  let text: String
  let done: Bool

  func send() throws {
    var data = try JSONEncoder().encode(self)
    data.append(10)
    try FileHandle.standardOutput.write(contentsOf: data)
  }
}

@main
@MainActor
struct FederCompletion {
  // Only an unused session can be handed to the next request.
  private static var prepared: (instructions: String, session: LanguageModelSession)?

  private static func warm(_ instructions: String) {
    guard prepared?.instructions != instructions else { return }
    let session = LanguageModelSession(instructions: instructions)
    session.prewarm()
    prepared = (instructions, session)
  }

  private static func serve() async throws {
    var active: Task<Void, Never>?
    defer { active?.cancel() }
    for try await line in FileHandle.standardInput.bytes.lines {
      let command = try JSONDecoder().decode(Command.self, from: Data(line.utf8))
      guard let instructions = command.instructions else {
        active?.cancel()
        continue
      }
      guard let id = command.id, let prompt = command.prompt else {
        warm(instructions)
        continue
      }
      let inline = command.inline == true
      let session: LanguageModelSession
      if inline, let ready = prepared, ready.instructions == instructions {
        session = ready.session
        prepared = nil
      } else {
        session = LanguageModelSession(instructions: instructions)
      }
      active?.cancel()
      active = Task {
        do {
          var text = ""
          let stream = session.streamResponse(to: prompt,
            options: GenerationOptions(maximumResponseTokens: inline ? 64 : nil))
          for try await snapshot in stream {
            try Task.checkCancellation()
            text = snapshot.content
            try Snapshot(id: id, text: text, done: false).send()
          }
          try Task.checkCancellation()
          try Snapshot(id: id, text: text, done: true).send()
        } catch {
          if Task.isCancelled { return }
          try? Snapshot(id: id, text: "", done: true).send()
        }
        if inline { warm(instructions) }
      }
    }
  }

  static func main() async {
    guard case .available = SystemLanguageModel.default.availability else { exit(1) }
    if CommandLine.arguments.contains("--check") {
      print("ready")
      return
    }

    do {
      try await serve()
    } catch {
      exit(1)
    }
  }
}
