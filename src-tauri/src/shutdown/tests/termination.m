#import <AppKit/AppKit.h>
#include <assert.h>

@interface FixtureDelegate : NSResponder <NSApplicationDelegate>
@end
@implementation FixtureDelegate
@end

@interface FixtureApplication : NSObject
@property(strong) id<NSApplicationDelegate> delegate;
@property int replies;
-(void)replyToApplicationShouldTerminate:(BOOL)value;
@end
@implementation FixtureApplication
-(void)replyToApplicationShouldTerminate:(BOOL)value {
    assert(value);
    self.replies++;
}
@end

// Exercise the delegate and both run-loop modes without opening a window.
static FixtureApplication *fixtureApp;
#define NSApp fixtureApp
#import "../termination.m"
#undef NSApp
static int requests, exits;
static int start(void) { return ++requests == 1 ? -1 : requests == 2; }
static void exitTauri(int code) { assert(code == 7); exits++; }

int main(void) {
    @autoreleasepool {
        fixtureApp = [FixtureApplication new];
        fixtureApp.delegate = [FixtureDelegate new];
        assert(atomic_install_quit_handler(start));
        assert(!atomic_install_quit_handler(start));
        assert([fixtureApp.delegate applicationShouldTerminate:(NSApplication *)(id)fixtureApp] == NSTerminateCancel);
        assert([fixtureApp.delegate applicationShouldTerminate:(NSApplication *)(id)fixtureApp] == NSTerminateLater);
        assert([fixtureApp.delegate applicationShouldTerminate:(NSApplication *)(id)fixtureApp] == NSTerminateLater);
        assert(requests == 2);
        assert(fixtureApp.replies == 0);
        atomic_finish_quit(2, exitTauri);
        CFRunLoopRunInMode((__bridge CFStringRef)NSModalPanelRunLoopMode, 0.01, false);
        assert(fixtureApp.replies == 1 && exits == 0);
        assert([fixtureApp.delegate applicationShouldTerminate:(NSApplication *)(id)fixtureApp] == NSTerminateNow);
        atomic_finish_quit(7, exitTauri);
        CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.01, false);
        assert(exits == 1 && fixtureApp.replies == 1);
    }
}
