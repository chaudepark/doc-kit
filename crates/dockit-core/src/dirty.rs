use std::sync::atomic::{AtomicBool, Ordering};

/// Decision returned when the user requests closing a window or quitting the app.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseDecision {
    /// No unsaved edits: close or quit immediately.
    Allow,
    /// Unsaved edits exist and no prompt is open yet: show confirmation dialog.
    Prompt,
    /// A confirmation dialog is already open: prevent duplicate prompts.
    IgnoreWhilePromptOpen,
}

/// Thread-safe dirty-document close guard shared between `WebView` IPC and window/menu events.
#[derive(Default, Debug)]
pub struct DirtyGuard {
    dirty: AtomicBool,
    prompt_open: AtomicBool,
}

impl DirtyGuard {
    pub fn set_dirty(&self, dirty: bool) {
        self.dirty.store(dirty, Ordering::SeqCst);
    }

    #[must_use]
    pub fn is_dirty(&self) -> bool {
        self.dirty.load(Ordering::SeqCst)
    }

    #[must_use]
    pub fn request_close(&self) -> CloseDecision {
        if !self.dirty.load(Ordering::SeqCst) {
            return CloseDecision::Allow;
        }
        if self
            .prompt_open
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
        {
            CloseDecision::Prompt
        } else {
            CloseDecision::IgnoreWhilePromptOpen
        }
    }

    pub fn finish_prompt(&self, discard: bool) {
        if discard {
            self.dirty.store(false, Ordering::SeqCst);
        }
        self.prompt_open.store(false, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_close_when_clean_and_guards_when_dirty() {
        let guard = DirtyGuard::default();
        assert!(!guard.is_dirty());
        assert_eq!(guard.request_close(), CloseDecision::Allow);

        guard.set_dirty(true);
        assert!(guard.is_dirty());
        assert_eq!(guard.request_close(), CloseDecision::Prompt);
        // Duplicate close request while dialog is open must not spawn a second prompt
        assert_eq!(guard.request_close(), CloseDecision::IgnoreWhilePromptOpen);

        // User cancels: stays dirty and can prompt again later
        guard.finish_prompt(false);
        assert!(guard.is_dirty());
        assert_eq!(guard.request_close(), CloseDecision::Prompt);

        // User confirms discard: clears dirty so follow-up close/exit proceeds
        guard.finish_prompt(true);
        assert!(!guard.is_dirty());
        assert_eq!(guard.request_close(), CloseDecision::Allow);
    }
}
