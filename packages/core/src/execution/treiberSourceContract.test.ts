import{expect,it}from'vitest';
import{treiberAcquireContract}from'./isolatedFixtureExit.js';
it('accepts real acquire operations with intervening comments',()=>expect(treiberAcquireContract(`Node* h=head_.load(std::memory_order_acquire); head_.compare_exchange_weak(h,h->next,std::memory_order_acquire, // success; publish pair
 std::memory_order_relaxed);`)).toBe(true));
it('does not credit contract words in comments or diagnostic strings',()=>expect(treiberAcquireContract(`// head_.load(std::memory_order_acquire)
const char* s="compare_exchange_weak(h,h->next,std::memory_order_acquire,std::memory_order_relaxed)";
head_.load(std::memory_order_relaxed);`)).toBe(false));
it('keeps rejecting a relaxed pop CAS',()=>expect(treiberAcquireContract(`head_.load(std::memory_order_acquire); head_.compare_exchange_weak(h,h->next,std::memory_order_relaxed,std::memory_order_relaxed);`)).toBe(false));
it('accepts a stronger acquire failure order permitted by the public contract',()=>expect(treiberAcquireContract(`head_.load(std::memory_order_acquire); head_.compare_exchange_weak(h,h->next,std::memory_order_acquire,std::memory_order_acquire);`)).toBe(true));
