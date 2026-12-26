#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <stdbool.h>

// AppKit accesses these only on the main thread.
static int (*requestQuit)(void);
static bool awaitingReply;

static NSApplicationTerminateReply shouldTerminate(id self, SEL command, NSApplication *app) {
    (void)self;
    (void)command;
    (void)app;
    if (awaitingReply) return NSTerminateLater;
    awaitingReply = true;
    int decision = requestQuit();
    if (decision > 0) return NSTerminateLater;
    awaitingReply = false;
    return decision < 0 ? NSTerminateCancel : NSTerminateNow;
}

bool atomic_install_quit_handler(int (*request)(void)) {
    id<NSApplicationDelegate> delegate = NSApp.delegate;
    SEL selector = @selector(applicationShouldTerminate:);
    if (!delegate || [delegate respondsToSelector:selector]) return false;
    struct objc_method_description method =
        protocol_getMethodDescription(@protocol(NSApplicationDelegate), selector, NO, YES);
    if (!method.types || !class_addMethod(object_getClass(delegate), selector,
                                          (IMP)shouldTerminate, method.types)) return false;
    requestQuit = request;
    // Refresh AppKit's cached optional delegate methods.
    NSApp.delegate = nil;
    NSApp.delegate = delegate;
    return true;
}

void atomic_finish_quit(int code, void (*exitTauri)(int)) {
    // AppKit runs a modal loop after NSTerminateLater. Tao's ordinary event queue alone
    // cannot deliver the reply there.
    CFRunLoopRef loop = CFRunLoopGetMain();
    NSArray *modes = @[NSDefaultRunLoopMode, NSModalPanelRunLoopMode];
    CFRunLoopPerformBlock(loop, (__bridge CFArrayRef)modes, ^{
        if (awaitingReply) {
            awaitingReply = false;
            [NSApp replyToApplicationShouldTerminate:YES];
        } else {
            exitTauri(code);
        }
    });
    CFRunLoopWakeUp(loop);
}
