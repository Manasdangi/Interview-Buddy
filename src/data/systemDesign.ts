export type SystemDesignLevel = 'Beginner' | 'Intermediate' | 'Advanced'

export type SystemDesignQuestion = {
  id: string
  title: string
  level: SystemDesignLevel
  summary: string
  tags: string[]
}

const question = (id: string, title: string, level: SystemDesignLevel, summary: string, tags: string[]): SystemDesignQuestion => ({ id, title, level, summary, tags })

/** Each id has a matching article in src/content/system-design/<id>.md. */
export const systemDesignQuestions: SystemDesignQuestion[] = [
  question('news-feed', 'News Feed (Facebook, X, LinkedIn)', 'Intermediate', 'Infinite feed with a post composer, optimistic reactions and fresh updates.', ['Pagination', 'Virtualization', 'Caching']),
  question('autocomplete', 'Autocomplete / Typeahead Search', 'Beginner', 'Suggestions as you type, without stale results, wasted requests or broken keyboard use.', ['Debounce', 'Race conditions', 'Accessibility']),
  question('chat-app', 'Chat Application (WhatsApp, Messenger)', 'Advanced', 'Real-time messaging with ordering, delivery states, offline sending and long histories.', ['WebSocket', 'IndexedDB', 'Ordering']),
  question('image-gallery', 'Infinite Image Gallery (Pinterest)', 'Intermediate', 'A masonry grid of thousands of images that stays smooth and never jumps.', ['Masonry', 'Lazy loading', 'Responsive images']),
  question('collaborative-editor', 'Collaborative Editor (Google Docs)', 'Advanced', 'Many people editing one document at once, with live cursors and no lost changes.', ['CRDT', 'Operational transform', 'Presence']),
  question('video-streaming', 'Video Streaming Player (YouTube, Netflix)', 'Advanced', 'Fast start, adaptive quality and accurate controls on any network.', ['HLS / DASH', 'Media Source', 'Buffering']),
  question('ecommerce-product', 'E-commerce Listing and Product Page (Amazon)', 'Intermediate', 'Search, filters and product pages that are fast, indexable and always honest about price and stock.', ['SSR', 'SEO', 'URL state']),
  question('checkout', 'Shopping Cart and Checkout', 'Intermediate', 'A cart and payment flow that never double-charges and survives refreshes and failures.', ['Idempotency', 'State machine', 'Security']),
  question('design-system', 'Design System / Component Library', 'Intermediate', 'Reusable, themeable, accessible components that many teams can adopt and upgrade safely.', ['Tokens', 'Component API', 'Versioning']),
  question('image-carousel', 'Image Carousel Component', 'Beginner', 'A touch-friendly, accessible carousel with a clean public API.', ['Component LLD', 'Gestures', 'Accessibility']),
  question('data-table', 'Data Table with Large Datasets', 'Intermediate', 'Sorting, filtering, pinned columns and editing across a very large number of rows.', ['Virtualization', 'Headless UI', 'Web Workers']),
  question('notifications', 'Notification System', 'Intermediate', 'In-app notifications, unread badges and web push that stay consistent across tabs.', ['SSE', 'Web Push', 'Multi-tab sync']),
  question('file-uploader', 'Resumable File Uploader (Drive, Dropbox)', 'Intermediate', 'Large uploads in chunks with progress, pause, retry and resume after a reload.', ['Chunked upload', 'Concurrency', 'Web Workers']),
  question('photo-sharing', 'Photo Sharing App (Instagram)', 'Intermediate', 'Feed, stories and posting photos from a slow phone on a slow network.', ['Image pipeline', 'Prefetching', 'Optimistic UI']),
  question('email-client', 'Email Client (Gmail)', 'Advanced', 'A huge mailbox that feels instant, works with the keyboard and syncs reliably.', ['Normalized store', 'Sync', 'HTML sanitising']),
  question('analytics-dashboard', 'Real-time Analytics Dashboard', 'Intermediate', 'Configurable widgets and live charts that stay responsive under a stream of data.', ['Streaming', 'Canvas', 'Widget framework']),
  question('kanban-board', 'Kanban Board (Trello, Jira)', 'Intermediate', 'Drag and drop across columns with optimistic moves and live teammates.', ['Drag and drop', 'Fractional ordering', 'Conflicts']),
  question('maps', 'Interactive Maps (Google Maps)', 'Advanced', 'Smooth pan and zoom over a world of tiles, with markers, search and routes.', ['Tiles', 'WebGL', 'Clustering']),
  question('micro-frontends', 'Micro-frontend Architecture', 'Advanced', 'Independent teams shipping parts of one product without breaking each other.', ['Module Federation', 'Routing', 'Isolation']),
  question('offline-notes', 'Offline-first Notes App (PWA)', 'Advanced', 'Everything works with no network, then syncs across devices without losing edits.', ['Service Worker', 'IndexedDB', 'Sync engine']),
]

export const guideId = 'how-to-answer'
