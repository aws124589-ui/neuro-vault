# User guide

A tour of NEURO//VAULT using one cake recipe that got out of hand. For the details of any feature, open **Settings → Help** in the app.

**[Watch all the clips as one video (3.5 min)](media/demo.mp4)**

- [Start here](#start-here)
- [The basics](#the-basics)
- [Note mode](#note-mode)
- [Connect an AI](#connect-an-ai)
- [Turn documents into a map](#turn-documents-into-a-map)
- [Bring your chats](#bring-your-chats)
- [Personal knowledge base](#personal-knowledge-base)
- [Evolve data](#evolve-data)
- [Tidy up with AI layout](#tidy-up-with-ai-layout)
- [Q&A](#qa)
- [Chat](#chat)
- [Problem solving](#problem-solving)
- [Clue reasoning](#clue-reasoning)
- [Deep fill](#deep-fill)
- [AI assistant](#ai-assistant)
- [Keep it safe](#keep-it-safe)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [How the clips were made](#how-the-clips-were-made)

## Start here

1. [Install the app](../README.md#install) and open it. The AI setup guide appears the first time. Choose **No AI for now** if you just want to look around.
2. Click **＋ New → Note**, then type a title and some content in the panel on the right.
3. Add a second note. Press <kbd>L</kbd> and click both notes to link them.

That's a knowledge graph. Everything saves automatically.

## The basics

![Writing a note, accepting AI link suggestions and searching](media/basics.gif)

- **Mentions link themselves.** When your text contains another note's title, it turns into a link in that note's color.
- **Move around** by dragging empty space and scrolling to zoom. Click **100%** to reset the view.
- **Search** every unlocked tab with <kbd>Ctrl</kbd>+<kbd>F</kbd>.
- **TOP5%, TOP15% and TOP25%** under a note show its percentile by number of links in that tab. Well-connected notes are bigger and brighter. Change the cut-offs in **Settings → Appearance**.
- **Undo** with <kbd>Ctrl</kbd>+<kbd>Z</kbd>. Each tab has its own history.
- **Use tabs** for separate topics. Each tab is its own graph.
- **Activate** the notes you care about with <kbd>Ctrl</kbd>+click. Q&A and Chat can then focus on those.

With an AI connected, the app can also suggest links after you edit a note. Each suggestion comes with a reason, and nothing is linked until you accept it.

## Note mode

For reading and writing longer notes, open one as a full page.

![Highlighting a passage and asking the tutor about another](media/note-mode.gif)

- First add the button: go to **Settings → Custom buttons** and choose **Note mode**.
- Write in Markdown, including headings, lists, quotes and code. Double-click the page to edit.
- Select text to **Highlight** it or **Ask the tutor**.
- The tutor reads the note with you and explains. It tells you when it adds something the note doesn't say, and it never changes your notes.
- <kbd>←</kbd> and <kbd>→</kbd> turn to the previous or next note.

## Connect an AI

Go to **Settings → AI model** and pick one:

| Option | What you need | Where your notes go |
|---|---|---|
| Ollama or LM Studio | The app running with a model downloaded | They stay on your computer |
| Online service | An OpenAI-compatible address, a model name and an API key | The content of each request goes to that provider |

Click **Test connection** when you're done. No AI is fine too: every note feature works without one.

### Make it fast: concurrency

Some features can send many requests at once instead of waiting for each answer. Here is one round of Evolve data on the same 12 notes:

![The same job at 1 request at a time and with all 12 at once](media/concurrency.gif)

**76 seconds became 20.** Set it up under **Settings → AI model**:

- **Concurrency:** the default for online services is 5. Raise it gradually. The app warns above 20, because many services start refusing requests.
- **RPM and TPM:** enter your provider's limits for requests and tokens per minute. The app waits when you get close.
- **Local models:** the server has to allow parallel requests too, and each one needs more memory.

Concurrency applies to Evolve data, Clue reasoning, filling short content, document analysis and organizing imported chats.

## Turn documents into a map

Give the app a document and get a map that remembers where everything came from.

![A PDF becoming a map, then a source opening at the exact sentence](media/documents.gif)

1. Open **More → Document analysis** and choose a file.
2. Check the concepts the AI found. Rename them or untick the ones you don't want.
3. Click **Create tab**.
4. Select a concept, then click its source. The built-in viewer opens the PDF at that page and highlights the sentence.

It reads PDF, Word, PowerPoint, Excel, text files and images. Images and scanned pages need a model that can see. For long files, enter a page range first.

## Bring your chats

Move your conversations from other AIs into the app and pick up where you left off.

1. Export your data from **ChatGPT, Claude, Gemini or Grok**. The import window explains how for each one.
2. Open **More → Bring Your Chats** and choose the file.
3. Search, preview and tick the chats you want.
4. To turn them into notes as well, tick **Also organize into nodes with AI**.
5. Click **Move into new tab**.

For DeepSeek and other services, copy the conversation and use **Paste text**.

The export file is read on your computer. Organizing chats with an online AI sends their content to that provider.

## Personal knowledge base

Keep reference files on hand so the AI can look things up before it answers. The technique is called RAG.

![Adding a PDF, then getting an answer that cites its page](media/knowledge-base.gif)

1. Turn it on in **Settings → Personal knowledge base**.
2. Choose an embedding model. The setup guide there can suggest one.
3. Import files, sync a folder, or click **Save to KB** on any note.
4. Choose where it's used: Q&A, Chat, the AI assistant or the tutor.

In the clip, none of the notes mention freezing. The answer comes from the PDF, with the page cited. If your chat model is an online service, the passages it needs are sent there with your question.

## Evolve data

Give the AI a few notes and let it grow the rest.

![12 notes growing into 312, then arranged into 12 topic trees](media/evolve.gif)

In this recording, **12 notes became 312 in 1 minute 41 seconds**, using 166 AI requests with concurrency set to 100.

> **Settings used:** 4 rounds, 5 per node, 300 in total, with content filling turned off. The AI wrote titles and short descriptions, not full notes. With the default **Regular fill**, thin notes get extra requests and the run takes longer.

1. Open **More → Evolve data**.
2. Choose the settings:

   | Setting | What it does | Default |
   |---|---|---|
   | Rounds | Each round expands what the last one added | 3 |
   | Max new per node | How far each note branches | 3 |
   | Max new in total | The overall limit, and the best control on time and cost | 40 |
   | Change angle each round | Looks at details, then uses, then causes, and so on | On |
   | Fill new nodes' content | Writes fuller text for thin notes | Regular fill |

3. Click **Authorize and start**. You confirm once for the tab.
4. Watch it grow. **Stop** keeps what's finished.
5. Read the report. **Undo this run** removes everything the run added.

The app copies the tab as a backup first, unless you untick that option. The AI can add notes and links and fill in notes it created. It can't delete anything or change what you wrote.

**Start small.** Try 40 new nodes, see whether you like the results, then go bigger. AI-written notes can be wrong, so check anything that matters.

## Tidy up with AI layout

After a big run, the graph is a ball of string. **More → AI layout** sorts it into topics.

- **AI reading** has the model read your notes and group them.
- **Vector similarity** uses an embedding model to compare meaning, and the AI only names the groups. It's the better choice for large graphs. First pick an embedding model such as `bge-m3` in **Settings → Personal knowledge base**.

In the clip above, 312 notes were grouped in 20 seconds. To get the same look, choose **Vector similarity**, **Center out**, and **Tree** inside each group. You can rename, recolor or remove groups before you click **Apply**, and undo it afterwards.

## Q&A

Ask a question, and the AI answers from the notes in this tab.

![Asking a question and seeing the reasoning path light up](media/qa.gif)

- Notes used in the answer are cited, and you can click them.
- The **reasoning path** lights up on the map, step by step.
- A citation check flags numbers that don't appear in the cited notes.
- Dashed nodes are drafts. Add the ones you want.

## Chat

Talk an idea through and let the map build itself on the side.

![Chatting while draft nodes appear](media/chat.gif)

- Turn on **Build graph while chatting** and pick a level: Lean, Standard or Rich.
- New ideas appear as **drafts**. Click **＋** to keep one or **Add all** to keep everything.
- Tick **Write directly** to skip drafts. Each reply is one undo step.
- Chats are saved with the tab.

## Problem solving

Switch Chat to **Problem solving** mode, and describe what's going wrong.

![Mapping causes and solutions for a sinking cake](media/problem.gif)

- **?** is a question, **!** is a cause and **➜** is a solution, linked with arrows.
- Mark solutions as **Adopted** or **Didn't work**, so you remember what you already tried.
- Right-click the question and choose **Arrange as fishbone** or **Arrange as tree**.

## Clue reasoning

Look for connections you haven't drawn yet.

![Checking pairs of notes and highlighting a finding](media/clue.gif)

Open **More → Clue reasoning**. The app picks promising pairs that aren't linked, and the AI judges each one. The best become **🔍 finding** notes with a reason and a confidence score. Click one in the report to light up its trail.

Findings are AI reasoning, not facts. The confidence score is the model's own opinion of itself.

## Deep fill

Turn a one-line note into something worth reading.

![Questions, answers and an outline added to a thin note](media/deep-fill.gif)

Select a note, open the **Complete** tab in its AI area, and click **Deep fill**. The AI asks what the note leaves out, answers those questions, and combines the answers you keep into an outline. Your original text stays at the top, and you see a preview before anything is replaced.

**Strength** sets the number of questions. Higher means more detail, more time and more AI requests.

## AI assistant

Not sure where something is, or don't feel like clicking? Ask.

![One sentence turning into a fishbone diagram](media/assistant.gif)

- It answers questions about the app from the built-in help.
- It can also do things for you: add and link notes, recolor, move, rename, or build a fishbone diagram.
- It lists the steps first, and nothing runs until you click. In tabs you've authorized for AI, adding steps run right away.
- It never locks tabs or touches your password.

## Keep it safe

- **Back up** with **More → Export backup**. All tabs go into one JSON file.
- **Encrypt a tab** by locking it. Click **⋯** on the tab bar, then **🔒** next to the tab. Use the strong option for sensitive data.
- **Don't lose the password.** It can't be recovered.
- **API keys aren't in backups.** They stay in Windows Credential Manager.

## Keyboard shortcuts

| Key | Action |
|---|---|
| <kbd>V</kbd> <kbd>E</kbd> <kbd>L</kbd> <kbd>A</kbd> | View, Edit, Link or Activate mode |
| <kbd>N</kbd> <kbd>C</kbd> <kbd>D</kbd> <kbd>Q</kbd> | Add a note, code, document or question node |
| <kbd>P</kbd> | Pin or unpin the selected node |
| <kbd>H</kbd> | Hide or show links |
| <kbd>Space</kbd> | Jump to a random node |
| Arrow keys | Move to the nearest node |
| <kbd>Ctrl</kbd>+<kbd>F</kbd> | Search |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> | Undo or redo |
| <kbd>Esc</kbd> | Close or go back |

## How the clips were made

- They show the real app with real AI answers. The 12 starting notes and the typed text were prepared; the AI produced the rest. The Clue reasoning clip starts from a map grown by an earlier Evolve run.
- Waiting time is sped up, and those captions say so. The times quoted are real.
- The pointer is drawn in by the recording script, which also picks the sample file instead of using the Windows file dialog.
- The PDF is a five-page sample written for this guide.
- The AI was DeepSeek (`deepseek-flash`). Embeddings ran locally in LM Studio with `bge-m3`.
- They were recorded just before version 0.9.254, when the labels read TOP5, TOP15 and TOP25 and meant a rank instead of a percentile.
- Each timing is from a single run. Yours will depend on the model, provider, network and notes.
