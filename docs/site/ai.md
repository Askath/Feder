# AI tools

Ask questions about saved notes, revise a selection or get suggestions as you type. AI starts off. You can use all three tools on a compatible Mac without an API key.

## Choose a provider

Press **⌘,**, select **AI** and turn on **Enable AI**. Choose an **AI provider** for project chat and Writing Tools.

- **Apple · On device** keeps your AI prompts and responses on your Mac. If the option is unavailable, check that you have a compatible Feder build, macOS 26 or later and Apple Intelligence turned on with its model ready. Feder won’t switch to a cloud provider if Apple can’t respond.
- **OpenRouter** or **OpenAI** uses GPT-4o mini. Paste a key from the selected provider into **API key**. Feder stores the key encrypted on your computer. Requests send text to the provider and may incur charges.

Set **Response language** and click **Save**. **Automatic** follows the language of your question in chat, the selected passage in Writing Tools and the sentence at the cursor for completions. Choose **German**, for example, to request German across all three tools.

**Inline completion** has its own setting. Leave it **Off** to request AI help only when you open chat or Writing Tools.

With a **Cloud** library, Apple project chat and Whole project completion fetch the project’s note list. Feder searches titles and short previews on your Mac. It can miss details farther down a note. Only the project ID goes to your library for this lookup. Feder does not send your questions, conversation, draft text or search terms. Current note completion and Writing Tools do not need this lookup.

## Ask this project

1. Open the project and [save](saving.md) any changes you want to ask about.
2. Press **⌘⇧A** or choose **AI → Ask This Project…**.
3. Type a question such as “When do we launch?” and press **Return**. The answer appears as it’s generated.
4. Once the answer finishes, ask a follow-up such as “Who sends the announcement?”

![An example chat identifies Tuesday, May 12 as launch day and names Maya as the person sending the announcement.](/assets/guide/ai-follow-up.png)

Chat is read-only. Feder gives the model your question, recent conversation and excerpts from saved notes in the current project. It can miss relevant details, so check important answers against the [original notes](search.md).

Press **Esc** to stop a response and close the conversation. Reopening chat starts a fresh conversation.

## Revise selected text

Select a passage and click **Writing Tools** in the [formatting popup](markdown.md#markdown-basics-format-a-note). You can also press **⌘⇧J** or choose **AI → Writing Tools…**.

![Writing Tools offers proofreading, shortening, lists, tables, headings, summaries and rewriting.](/assets/guide/ai-writing-tools.png)

Choose **Checklist** to turn a paragraph into Markdown tasks, or type an instruction such as “Shorten this to three bullets and keep every deadline” and press **Return**. The model receives only your selection and instruction. For Apple, select up to 4,000 characters at a time.

Review the suggested Markdown as it appears. **Apply** becomes available when the response finishes. Click it to replace your selection, or press **Esc** to keep the original. Press **⌘Z** to undo an applied edit.

## Complete text as you type

In **Settings → AI**, set **Inline completion** to **Apple · On device** or **API provider**. You can use Apple for suggestions even if you use OpenRouter or OpenAI for chat and writing.

Choose **Completion context** and click **Save**.

- **Current note** uses nearby draft text on both sides of the cursor, including unsaved edits.
- **Whole project** also includes excerpts from up to three matching saved notes in the same project.

With **API provider**, Feder sends this context automatically when you pause while typing. Charges can apply even if you dismiss a suggestion.

Pause mid-sentence to see a suggestion in muted text. Apple and OpenRouter show words as they arrive. For example, after `Ich bin mü`, you might see `de nach dem langen Tag.` Press **Tab** to accept just the visible suggestion, press **Esc** to dismiss it or keep typing. If your typing matches the suggestion, Feder keeps showing the remaining words.

## Turn off AI or remove a key

- To stop suggestions only, set **Inline completion** to **Off** and click **Save**.
- To disable all three tools, turn off **Enable AI** and click **Save**. Feder keeps your settings and encrypted key.
- To remove the stored key, open **Settings → AI** with **Enable AI** checked, set **AI provider** to **Off** and click **Save**. Switching to Apple alone keeps your key saved.
