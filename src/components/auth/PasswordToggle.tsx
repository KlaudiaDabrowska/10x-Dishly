import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";

interface PasswordToggleProps {
  visible: boolean;
  onToggle: () => void;
  confirmation?: boolean;
}

export function PasswordToggle({ visible, onToggle, confirmation = false }: PasswordToggleProps) {
  return (
    <Button
      variant="ghost"
      size="icon"
      type="button"
      onClick={onToggle}
      className="text-muted-foreground absolute inset-y-0 end-0"
      aria-label={`${visible ? "Ukryj" : "Pokaż"} ${confirmation ? "potwierdzenie hasła" : "hasło"}`}
    >
      {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
    </Button>
  );
}
