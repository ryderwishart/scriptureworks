import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Search,
} from 'lucide-solid';
import { SegmentTabs } from './ui';
import { chaptersInBook, packVerseId, type BookMeta } from '../types';

interface BookChapterPickerProps {
  books: BookMeta[];
  activeBookId: number;
  activeChapter: number;
  activeVerse: number;
  open: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  onJumpVerse: (verseId: number) => void;
  onStepVerse: (delta: number) => void;
  onStepChapter: (delta: number) => void;
}

export function BookChapterPicker(props: BookChapterPickerProps) {
  const [step, setStep] = createSignal<'book' | 'chapter'>('book');
  const [testament, setTestament] = createSignal<'all' | 'ot' | 'nt'>('all');
  const [filterText, setFilterText] = createSignal('');
  const [pickedBookId, setPickedBookId] = createSignal<number>(props.activeBookId);
  let filterInputRef: HTMLInputElement | undefined;

  // Reset to Book step (or keep current testament in view) whenever opened
  createEffect(() => {
    if (props.open) {
      setStep('book');
      setPickedBookId(props.activeBookId);
      setFilterText('');
      setTestament(props.activeBookId >= 40 ? 'nt' : 'ot');
      setTimeout(() => filterInputRef?.focus(), 20);
    }
  });

  const activeBook = createMemo(
    () => props.books.find((b) => b.id === props.activeBookId) ?? null
  );

  const pickedBook = createMemo(
    () => props.books.find((b) => b.id === pickedBookId()) ?? activeBook()
  );

  const filteredBooks = createMemo(() => {
    const q = filterText().trim().toLowerCase();
    return props.books.filter((b) => {
      if (!q) {
        if (testament() === 'ot' && b.isNt) return false;
        if (testament() === 'nt' && !b.isNt) return false;
      } else {
        const hit =
          b.name.toLowerCase().includes(q) ||
          b.usfm.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  });

  const chapterNumbers = createMemo(() => {
    const count = chaptersInBook(pickedBookId());
    return Array.from({ length: count }, (_, i) => i + 1);
  });

  function selectBook(bookId: number) {
    const chCount = chaptersInBook(bookId);
    if (chCount <= 1) {
      props.onJumpVerse(packVerseId(bookId, 1, 1));
      props.onClose();
      return;
    }
    setPickedBookId(bookId);
    setStep('chapter');
  }

  function selectChapter(ch: number) {
    props.onJumpVerse(packVerseId(pickedBookId(), ch, 1));
    props.onClose();
  }

  return (
    <div class="browse-nav">
      <div class="nav-stepper">
        <button
          type="button"
          class="btn btn-ghost btn-xs nav-step-btn"
          onClick={() => props.onStepChapter(-1)}
          title="Previous chapter"
          aria-label="Previous chapter"
        >
          <ChevronsLeft size={13} />
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-xs nav-step-btn"
          onClick={() => props.onStepVerse(-1)}
          title="Previous verse"
          aria-label="Previous verse"
        >
          <ChevronLeft size={13} />
        </button>

        <div class="popover-anchor">
          <button
            type="button"
            class={`book-trigger-btn ${props.open ? 'active' : ''}`}
            aria-expanded={props.open}
            onClick={props.onToggleOpen}
            title="Select Book and Chapter (2-step grid)"
          >
            <span class="book-trigger-name">{activeBook()?.name ?? 'Passage'}</span>
            <span class="book-trigger-ref tabular-nums">
              {props.activeChapter}:{props.activeVerse}
            </span>
            <ChevronDown size={12} />
          </button>

          <Show when={props.open}>
            <div class="dropdown-panel dropdown-right book-picker-panel">
              <Show
                when={step() === 'book'}
                fallback={
                  /* STEP 2: CHAPTER GRID */
                  <div>
                    <div class="picker-header">
                      <button
                        type="button"
                        class="btn btn-ghost btn-xs"
                        onClick={() => setStep('book')}
                      >
                        <ArrowLeft size={12} /> Books
                      </button>
                      <span class="picker-title">{pickedBook()?.name}</span>
                      <span class="pane-meta">{chapterNumbers().length} ch</span>
                    </div>
                    <div class="chapter-grid scroller">
                      <For each={chapterNumbers()}>
                        {(ch) => (
                          <button
                            type="button"
                            class={`chapter-tile tabular-nums ${
                              pickedBookId() === props.activeBookId && ch === props.activeChapter
                                ? 'active'
                                : ''
                            }`}
                            onClick={() => selectChapter(ch)}
                          >
                            {ch}
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                }
              >
                {/* STEP 1: BOOK GRID */}
                <div>
                  <div class="picker-header">
                    <SegmentTabs
                      ariaLabel="Testament filter"
                      value={testament()}
                      onChange={setTestament}
                      options={[
                        { value: 'ot', label: 'OT (39)' },
                        { value: 'nt', label: 'NT (27)' },
                        { value: 'all', label: 'All' },
                      ]}
                    />
                    <Show when={activeBook() && chaptersInBook(props.activeBookId) > 1}>
                      <button
                        type="button"
                        class="btn btn-ghost btn-xs"
                        onClick={() => {
                          setPickedBookId(props.activeBookId);
                          setStep('chapter');
                        }}
                        title={`Jump straight to ${activeBook()?.name} chapters`}
                      >
                        {activeBook()?.usfm} Ch →
                      </button>
                    </Show>
                  </div>

                  <div class="picker-filter-wrap">
                    <Search size={12} class="picker-filter-icon" />
                    <input
                      ref={filterInputRef}
                      type="text"
                      class="picker-filter-input"
                      placeholder="Filter 66 books…"
                      value={filterText()}
                      onInput={(e) => setFilterText(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && filteredBooks().length > 0) {
                          e.preventDefault();
                          selectBook(filteredBooks()[0].id);
                        }
                      }}
                    />
                  </div>

                  <div class="book-grid scroller">
                    <For each={filteredBooks()}>
                      {(b) => (
                        <button
                          type="button"
                          class={`book-tile ${b.id === props.activeBookId ? 'active' : ''}`}
                          onClick={() => selectBook(b.id)}
                          title={`${b.name} (${chaptersInBook(b.id)} chapters)`}
                        >
                          <span class="book-tile-name">{b.name}</span>
                          <span class="book-tile-ch">{chaptersInBook(b.id)}</span>
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </Show>
        </div>

        <button
          type="button"
          class="btn btn-ghost btn-xs nav-step-btn"
          onClick={() => props.onStepVerse(1)}
          title="Next verse"
          aria-label="Next verse"
        >
          <ChevronRight size={13} />
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-xs nav-step-btn"
          onClick={() => props.onStepChapter(1)}
          title="Next chapter"
          aria-label="Next chapter"
        >
          <ChevronsRight size={13} />
        </button>
      </div>
    </div>
  );
}
