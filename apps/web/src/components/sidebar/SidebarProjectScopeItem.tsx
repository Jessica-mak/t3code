import {
  DndContext,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS, useCombinedRefs } from "@dnd-kit/utilities";
import { useGT } from "gt-react";
import { GripVerticalIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "~/lib/utils";
import { Checkbox } from "../ui/checkbox";
import { ComboboxItem } from "../ui/combobox";

const projectCollisions: CollisionDetection = (args) => {
  const point = args.pointerCoordinates;
  if (point === null) return [];
  return pointerWithin(args).filter(({ id }) => {
    const target = args.droppableContainers.find((container) => container.id === id);
    const node = target?.node.current;
    return (
      node != null &&
      target?.data.current?.pinned === args.active.data.current?.pinned &&
      node.contains(node.ownerDocument.elementFromPoint(point.x, point.y))
    );
  });
};

export function SidebarProjectScopeDrag(props: {
  onDragEnd: (event: DragEndEvent) => void;
  children: ReactNode;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={projectCollisions}
      modifiers={[restrictToVerticalAxis]}
      onDragEnd={props.onDragEnd}
    >
      {props.children}
    </DndContext>
  );
}

export function SidebarProjectScopeItem(props: {
  item: { value: string; label: string };
  index: number;
  setSize: number;
  pinned: boolean;
  checked: boolean;
  dragDisabled: boolean;
  onToggle: () => void;
  onContextMenu: ComponentProps<typeof ComboboxItem>["onContextMenu"];
  children: ReactNode;
}) {
  const gt = useGT();
  const { item, index, setSize, pinned, checked, dragDisabled, onToggle, onContextMenu, children } =
    props;
  const project = item.label;
  const { listeners, setActivatorNodeRef, setNodeRef, transform, isDragging } = useDraggable({
    id: item.value,
    disabled: dragDisabled,
    data: { pinned },
  });
  const drop = useDroppable({ id: item.value, disabled: dragDisabled, data: { pinned } });
  const ref = useCombinedRefs(setNodeRef, drop.setNodeRef);

  return (
    <ComboboxItem
      ref={ref}
      value={item.value}
      index={index}
      aria-posinset={index + 1}
      aria-setsize={setSize}
      hideIndicator
      selectedFill={false}
      aria-label={project}
      aria-selected={checked}
      render={
        <div
          className={cn(
            "group/project-scope",
            isDragging && "pointer-events-none relative z-10 bg-popover shadow-md",
            drop.isOver && !isDragging && "ring-1 ring-ring ring-inset",
          )}
          style={{ transform: CSS.Translate.toString(transform) }}
        />
      }
      onContextMenu={onContextMenu}
      onPointerDownCapture={(event) => {
        if (event.target instanceof Element && event.target.closest("[data-project-drag-grip]")) {
          // Base UI prevents the pointerdown before dnd-kit can activate.
          event.preventBaseUIHandler();
        }
      }}
    >
      <span className="flex size-4 shrink-0 items-center justify-center">
        {!dragDisabled && (
          <span
            ref={setActivatorNodeRef}
            data-project-drag-grip
            role="img"
            aria-label={gt`Drag to reorder ${{ project }}`}
            className="flex h-6 w-full touch-none cursor-grab items-center justify-center text-muted-foreground opacity-0 group-hover/project-scope:opacity-100 group-focus-within/project-scope:opacity-100 in-data-highlighted:opacity-100 active:cursor-grabbing pointer-coarse:opacity-100"
            onPointerDown={(event) => {
              listeners?.onPointerDown?.(event);
              event.preventDefault();
            }}
            onClick={(event) => event.stopPropagation()}
            onMouseUp={(event) => event.stopPropagation()}
          >
            <GripVerticalIcon className="size-3.5" />
          </span>
        )}
      </span>
      <Checkbox
        aria-label={gt`Show ${{ project }}`}
        tabIndex={-1}
        checked={checked}
        onCheckedChange={onToggle}
        onMouseUp={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      />
      {children}
    </ComboboxItem>
  );
}
