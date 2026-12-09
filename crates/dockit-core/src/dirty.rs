use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseDecision {
    Allow,
    Prompt,
    IgnoreWhilePromptOpen,
}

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

    fn dirty_guard_with_prompt_open() -> DirtyGuard {
        let guard = DirtyGuard::default();
        guard.set_dirty(true);
        assert_eq!(guard.request_close(), CloseDecision::Prompt);
        guard
    }

    #[test]
    fn allows_close_when_clean_and_prompts_when_dirty() {
        let guard = DirtyGuard::default();
        assert!(!guard.is_dirty());
        assert_eq!(guard.request_close(), CloseDecision::Allow);

        guard.set_dirty(true);
        assert!(guard.is_dirty());
        assert_eq!(guard.request_close(), CloseDecision::Prompt);
    }

    #[test]
    fn a_second_close_request_while_the_prompt_is_open_opens_no_second_prompt() {
        let guard = dirty_guard_with_prompt_open();
        assert_eq!(guard.request_close(), CloseDecision::IgnoreWhilePromptOpen);
    }

    #[test]
    fn cancelling_the_prompt_keeps_the_edits_and_prompts_again_next_time() {
        let guard = dirty_guard_with_prompt_open();
        guard.finish_prompt(false);
        assert!(guard.is_dirty());
        assert_eq!(guard.request_close(), CloseDecision::Prompt);
    }

    #[test]
    fn discarding_in_the_prompt_clears_the_edits_so_the_close_proceeds() {
        let guard = dirty_guard_with_prompt_open();
        guard.finish_prompt(true);
        assert!(!guard.is_dirty());
        assert_eq!(guard.request_close(), CloseDecision::Allow);
    }
}
