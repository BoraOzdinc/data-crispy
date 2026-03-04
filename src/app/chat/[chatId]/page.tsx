"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Separator } from "~/components/ui/separator";
import { SidebarTrigger } from "~/components/ui/sidebar";
import { DataProvider } from "~/lib/data-context";
import { ChatProvider } from "~/lib/chat/chat-context";
import { ChatView } from "~/components/chat/chat-view";
import { AnalysisPane } from "~/components/chat/analysis-pane";

export default function ChatPage() {
  const [isResizing, setIsResizing] = useState(false);
  const [paneWidth, setPaneWidth] = useState(50);
  const [isDesktop, setIsDesktop] = useState(false);
  const mainContentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const checkDesktop = () => {
      setIsDesktop(window.innerWidth >= 1024);
    };
    checkDesktop();
    window.addEventListener("resize", checkDesktop);
    return () => window.removeEventListener("resize", checkDesktop);
  }, []);

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  };

  const handleMouseUp = () => {
    setIsResizing(false);
  };

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (isResizing && mainContentRef.current) {
        const rect = mainContentRef.current.getBoundingClientRect();
        const newWidth = ((e.clientX - rect.left) / rect.width) * 100;
        if (newWidth > 25 && newWidth < 75) {
          setPaneWidth(newWidth);
        }
      }
    },
    [isResizing],
  );

  useEffect(() => {
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [handleMouseMove]);

  return (
    <DataProvider>
      <ChatProvider>
        <div className="flex h-screen flex-col bg-background">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur-sm">
            <SidebarTrigger className="-ml-1" />
            <Separator
              orientation="vertical"
              className="mr-2 data-[orientation=vertical]:h-4"
            />
            <h1 className="text-lg font-semibold text-foreground">
              Crispy Chat
            </h1>
          </header>
          <div className="flex flex-1 overflow-hidden" ref={mainContentRef}>
            <div
              className="flex w-full flex-col lg:border-r"
              style={{
                flexBasis: isDesktop ? `${paneWidth}%` : "100%",
              }}
            >
              <ChatView />
            </div>

            <div
              className="hidden w-2 cursor-col-resize bg-border hover:bg-accent lg:block"
              onMouseDown={handleMouseDown}
            />

            <div className="hidden flex-1 overflow-y-auto p-4 lg:block">
              <AnalysisPane />
            </div>
          </div>
        </div>
      </ChatProvider>
    </DataProvider>
  );
}
