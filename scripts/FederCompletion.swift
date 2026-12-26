import Foundation
import FoundationModels

private struct Request: Decodable {
  let instructions: String
  let prompt: String
  let inline: Bool
}

@main
struct FederCompletion {
  static func main() async {
    guard case .available = SystemLanguageModel.default.availability else { exit(1) }
    if CommandLine.arguments.contains("--check") {
      print("ready")
      return
    }

    do {
      let data = FileHandle.standardInput.readDataToEndOfFile()
      let request = try JSONDecoder().decode(Request.self, from: data)
      let session = LanguageModelSession(instructions: request.instructions)
      let response = try await session.respond(
        to: request.prompt, options: GenerationOptions(maximumResponseTokens: request.inline ? 64 : nil))
      print(response.content, terminator: "")
    } catch {
      exit(1)
    }
  }
}
