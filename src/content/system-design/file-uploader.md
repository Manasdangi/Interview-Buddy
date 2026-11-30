## What the interviewer is testing

Design the upload experience of a cloud drive: many files, including very large ones, with progress, pause, resume and retry. It tests **chunked uploads, concurrency control, failure recovery, state per file and secure direct-to-storage uploads**.

## The whole flow at a glance

```flow
== Start
user | Drops a large video file
app | Checks size and type | Server checks again
server | Creates an upload and gives a part size
screen | Shows the file with a progress bar
== Upload in parts
app | Cuts the file into parts | File is not loaded fully into memory
server | Gives short-lived upload links
app | Sends a few parts at a time | Straight to storage
screen | Progress bar moves
app | Saves each finished part number | ! Part fails: retry only that part
== Network drops or tab closes
screen | Shows "Paused"
user | Returns and picks the same file
server | Says which parts it already has
app | Uploads only the missing parts
== Finish
server | Joins the parts and scans the file
screen | Shows "Done" | Failed scan: shows "Rejected"
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Largest file? | 5 GB |
| Resume after closing the tab? | Yes, after the user picks the file again |
| Many files or folders? | Hundreds at once, folders by drag and drop |
| Where do bytes go? | Directly to object storage |
| Processing after upload? | Virus scan and thumbnails |

## Requirements

### Functional

- Choose files by dialog, drag and drop or paste.
- Show progress per file and overall.
- Pause, resume, cancel and retry.
- Continue while navigating inside the app.

### Non-functional

- A network drop loses at most the parts in flight.
- Memory use stays small for huge files.
- The interface remains responsive.
- Corrupted data is detected.

### Out of scope

Storage backend design, sharing permissions, file preview.

## High-level design (HLD)

```mermaid
flowchart TB
  UI["Upload panel and drop zone"] --> Manager["Upload manager<br/>queue and concurrency"]
  Manager --> Task["Upload task per file"]
  Task --> Chunker["Chunker<br/>Blob slices"]
  Task --> Hash["Checksum worker"]
  Task --> Net["Part uploader with retry"]
  Manager <--> DB[("IndexedDB<br/>upload records")]
  Task --> API["Upload API"]
  Net -->|signed URLs| Storage["Object storage"]
  API --> Storage
  API --> Jobs["Scan and thumbnail jobs"]
```

| Part | Responsibility |
| --- | --- |
| Upload manager | Global queue; lives above the router |
| Upload task | State machine for one file |
| Chunker | `file.slice()` creates parts without reading the whole file |
| Part uploader | Sends one part, reports progress, retries |
| Upload API | Creates sessions, signs URLs, completes uploads |

Bytes go **directly to storage** with short-lived signed URLs, so application servers do not carry large traffic.

## Low-level design (LLD)

```mermaid
classDiagram
  class UploadManager {
    +add(files)
    +pause(id)
    +resume(id)
    +cancel(id)
    +subscribe(listener)
    -maxParallel number
  }
  class UploadTask {
    +status Status
    +uploadedBytes number
    +start()
    +abort()
  }
  class PartQueue {
    +next() Part
    +complete(part, tag)
  }
  class Uploader {
    +put(url, blob, onProgress, signal)
  }
  UploadManager "1" --> "many" UploadTask
  UploadTask --> PartQueue
  UploadTask --> Uploader
```

### File state

```mermaid
stateDiagram-v2
  [*] --> Queued
  Queued --> Preparing : slot free
  Preparing --> Uploading : session created
  Uploading --> Paused : user pauses or offline
  Paused --> Queued : resume
  Uploading --> Completing : all parts done
  Completing --> Processing : assembled
  Processing --> Done : scan passed
  Processing --> Rejected : scan failed
  Uploading --> Failed : retries used up
  Failed --> Queued : retry
  Queued --> Cancelled
  Uploading --> Cancelled
```

### Concurrency pool

```ts
async function runPool(parts: Part[], limit: number, upload: (p: Part) => Promise<void>, signal: AbortSignal) {
  const queue = [...parts]
  const worker = async () => {
    while (queue.length && !signal.aborted) {
      const part = queue.shift()!
      await withRetry(() => upload(part), { attempts: 5, signal })
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, parts.length) }, worker))
}
```

Make the limit **global**, for example four parts at once across all files, by letting one pool take parts from every active file in turn, so small files are not stuck behind one giant file. When one part fails for good, abort the rest of that task.

### Progress

```ts
function putPart(url: string, blob: Blob, onProgress: (loaded: number) => void, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => (xhr.status < 300 ? resolve(xhr.getResponseHeader('ETag')!) : reject(xhr.status))
    xhr.onerror = () => reject(new Error('network'))
    signal.addEventListener('abort', () => { xhr.abort(); reject(signal.reason) }, { once: true })
    xhr.open('PUT', url)
    xhr.send(blob)
  })
}
```

`XMLHttpRequest` gives upload progress with wide support, which `fetch` does not readily offer. The storage service must expose the `ETag` header through CORS. File progress is completed parts plus the loaded bytes of parts in flight; reset a part's bytes when it retries.

## Data model

```ts
interface UploadRecord {
  localId: string
  sessionId: string
  fingerprint: string          // name, size, last modified, sample hash
  fileName: string
  size: number
  partSize: number
  completed: { partNumber: number; tag: string }[]
  status: string
  createdAt: number
}
```

Records are saved to IndexedDB after each part. File contents are not copied there.

## API design

```text
POST   /uploads                     { name, size, type, parentId } -> { id, partSize }
POST   /uploads/{id}/part-urls      { partNumbers: [5,6,7,8] }     -> signed URLs
GET    /uploads/{id}                -> parts the storage already has
POST   /uploads/{id}/complete       { parts: [{ partNumber, tag }] }
DELETE /uploads/{id}                abort and delete parts
```

Part size is chosen by the server, for example 8 MB, larger for huge files, within the storage provider's limits. Small files use a single request.

## Key flow: upload with an interruption

```mermaid
sequenceDiagram
  participant M as Manager
  participant A as Upload API
  participant S as Storage
  M->>A: create session
  A-->>M: id and part size
  M->>A: signed URLs for parts 1 to 4
  M->>S: PUT parts in parallel
  S-->>M: tags
  M--xS: connection lost
  M->>M: pause and save record
  Note over M: Back online or tab reopened
  M->>A: which parts exist?
  A-->>M: 1, 2 and 3
  M->>S: PUT remaining parts
  M->>A: complete with tags
  A-->>M: file ready for scanning
```

## Deep dives

### Resuming after a reload

The browser cannot reopen a local file by itself (apart from file handle APIs in some browsers). Ask the user to select it again, match the **fingerprint**, then upload only missing parts. The server's list of parts is authoritative.

### Retries

Retry network errors, timeouts and `5xx` with exponential backoff and jitter. An expired signed URL needs a new one, not a plain retry. `4xx` such as quota exceeded stops with a clear message. Use a stall timer that aborts a part making no progress.

### Checksums

Compute a checksum per part in a Web Worker and send it, so storage rejects corrupted bytes. Hashing a whole multi-gigabyte file must be streamed in chunks.

### Many small files

Per-request overhead dominates. Create sessions in batches, raise concurrency moderately, and update the interface in batches. Virtualize the file list.

### Closing the tab

Warn with `beforeunload` while uploads run. Background upload APIs have limited support, so do not depend on them. A server job should clean abandoned sessions.

## Performance, accessibility and security

- Throttle progress updates to a few per second per file.
- The drop zone also works as a button; announce start, completion and failure rather than every percent; progress bars use `progress` or `role="progressbar"`.
- **Never trust the file**: the server checks size and real content type, scans it, generates its own storage key, and serves downloads from a separate origin with safe headers.
- Signed URLs expire quickly and allow one object and method.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Target | Direct to storage | Through own server | The server must inspect bytes in transit |
| Protocol | Multipart parts | Single request | Files are small |
| Parallelism | Global limit | Per file | One file at a time |
| Part size | Medium, adaptive | Very small | Networks are extremely unreliable |
| Progress API | XMLHttpRequest | fetch | Progress is not needed |

## Follow-up questions

### How do you avoid uploading a file the server already has?

Hash it and ask first. Only allow this within the same user or tenant, or the answer leaks whether someone else has the file.

### How would two tabs avoid uploading the same record?

Take a Web Lock named after the upload id.

### How do you estimate time remaining?

A moving average of throughput over the last several seconds, shown only after it stabilises.

## 60-second recap

A **manager** above the router runs a **state machine per file** with a **global concurrency pool**. Large files are sliced into **parts** sent straight to storage through **signed URLs**, with retries and progress. Completed parts are recorded in **IndexedDB** and confirmed by the server, so uploads **resume**. The server validates and scans everything.
