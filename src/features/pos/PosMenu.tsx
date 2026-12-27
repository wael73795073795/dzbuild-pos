<button
            type="button"
            onClick={() => go("/staff-attendance")}
            title="حضور وانصراف الموظفين"
            style={{
              backgroundImage: "linear-gradient(135deg, rgba(16, 185, 129, 0.18), rgba(16, 185, 129, 0.05))",
              borderColor: "rgba(52, 211, 153, 0.45)",
            }}
            className="group relative flex min-h-32 flex-col items-center justify-center gap-3 rounded-control border bg-surface p-4 text-center shadow-sm transition-transform hover:scale-[1.03]"
          >
            <span
              style={{
                backgroundColor: "rgba(52, 211, 153, 0.22)",
                color: "#34d399",
              }}
              className="flex size-14 items-center justify-center rounded-2xl transition-transform group-hover:scale-110"
            >
              <Puzzle aria-hidden style={{ color: "#34d399" }} className="size-8" />
            </span>
            <span className="text-sm font-bold leading-snug text-ink">حضور وانصراف الموظفين</span>
          </button>
