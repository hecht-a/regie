package main

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
)

// Pages du pavé de boutons : des onglets (Jeu, Musique, Guitare) entre lesquels on range
// ses boutons. Sans page déclarée, le pavé n'a qu'une grille, comme avant. Un bouton sans
// page (champ vide) appartient à la première.

const (
	maxMacroPages       = 8
	defaultFirstPage    = "Principale" // nom donné à la grille d'origine quand on ajoute une première page
	macroPageAdd        = "add"
	macroPageRename     = "rename"
	macroPageDelete     = "delete"
	macroPagePalette    = "palette"
	maxMacroPageNameLen = 16
)

func normalizePageName(name string) (string, error) {
	name, err := normalizeName(name)
	if err != nil {
		return "", err
	}
	if len([]rune(name)) > maxMacroPageNameLen {
		return "", fmt.Errorf("nom de page trop long (%d caractères au plus)", maxMacroPageNameLen)
	}
	return name, nil
}

func (c Config) pageIndex(name string) int {
	return slices.IndexFunc(c.MacroPages, func(page string) bool { return strings.EqualFold(page, name) })
}

// macroPage rend la page où se trouve un bouton : la sienne, ou la première.
func (c Config) macroPage(macro Macro) string {
	if macro.Page != "" && c.pageIndex(macro.Page) > 0 {
		return c.MacroPages[c.pageIndex(macro.Page)]
	}
	if len(c.MacroPages) > 0 {
		return c.MacroPages[0]
	}
	return ""
}

// withMacroPage range un bouton sur une page déclarée ; la première se note par un champ vide.
func (c Config) withMacroPage(macro Macro) (Macro, error) {
	if macro.Page == "" {
		return macro, nil
	}
	position := c.pageIndex(macro.Page)
	if position < 0 {
		return macro, fmt.Errorf("page inconnue : %q", macro.Page)
	}
	macro.Page = ""
	if position > 0 {
		macro.Page = c.MacroPages[position]
	}
	return macro, nil
}

// checkLongPress vérifie le bouton qu'un appui long doit déclencher : un autre bouton, qui
// existe, et qui agit d'un coup (un bouton maintenu n'a pas de sens au bout d'un appui long).
func (c Config) checkLongPress(macro Macro) error {
	if macro.LongPress == 0 {
		return nil
	}
	position := c.macroPosition(macro.LongPress)
	switch {
	case position < 0 || macro.LongPress == macro.ID:
		return fmt.Errorf("bouton d'appui long inconnu : %d", macro.LongPress)
	case c.Macros[position].Mode == macroHold || slices.Contains([]string{macroKindLabel, macroKindValue, macroKindFader}, c.Macros[position].Kind):
		return errors.New("un appui long ne peut déclencher qu'un bouton qui agit d'un coup")
	}
	return nil
}

// EditMacroPages ajoute, renomme ou supprime une page du pavé.
func (h *Hub) EditMacroPages(ctx context.Context, action, name, to string) error {
	return h.do(ctx, func() error {
		updated := h.config
		updated.MacroPages = slices.Clone(h.config.MacroPages)
		updated.Macros = slices.Clone(h.config.Macros)
		updated.MacroPalettes = maps.Clone(h.config.MacroPalettes)
		var err error
		switch action {
		case macroPageAdd:
			err = updated.addMacroPage(name)
		case macroPageRename:
			err = updated.renameMacroPage(name, to)
		case macroPageDelete:
			err = updated.deleteMacroPage(name)
		case macroPagePalette:
			err = updated.setPagePalette(name, to)
		default:
			err = fmt.Errorf("action inconnue : %q", action)
		}
		if err != nil {
			return invalid(err)
		}
		return h.saveConfig(updated)
	})
}

func (c *Config) addMacroPage(name string) error {
	name, err := normalizePageName(name)
	if err != nil {
		return err
	}
	// La grille d'origine devient la première page, pour que la nouvelle ait un onglet voisin.
	if len(c.MacroPages) == 0 && !strings.EqualFold(name, defaultFirstPage) {
		c.MacroPages = []string{defaultFirstPage}
	}
	if c.pageIndex(name) >= 0 {
		return fmt.Errorf("la page « %s » existe déjà", name)
	}
	if len(c.MacroPages) >= maxMacroPages {
		return fmt.Errorf("%d pages au plus", maxMacroPages)
	}
	c.MacroPages = append(c.MacroPages, name)
	return nil
}

func (c *Config) renameMacroPage(from, to string) error {
	position := c.pageIndex(from)
	if position < 0 {
		return fmt.Errorf("page inconnue : %q", from)
	}
	to, err := normalizePageName(to)
	if err != nil {
		return err
	}
	if other := c.pageIndex(to); other >= 0 && other != position {
		return fmt.Errorf("la page « %s » existe déjà", to)
	}
	old := c.MacroPages[position]
	c.MacroPages[position] = to
	// La palette suit le nom de la page ; celle de la première a une clé vide, qui ne change pas.
	if palette, found := c.MacroPalettes[old]; found && position > 0 {
		delete(c.MacroPalettes, old)
		c.MacroPalettes[to] = palette
	}
	for i := range c.Macros {
		if c.Macros[i].Page != "" && strings.EqualFold(c.Macros[i].Page, old) {
			c.Macros[i].Page = to
		}
	}
	return nil
}

// deleteMacroPage retire une page. Ses boutons ne sont pas supprimés : ils rejoignent la
// première page, à la suite, sans leur ancienne place sur la grille.
func (c *Config) deleteMacroPage(name string) error {
	position := c.pageIndex(name)
	if position < 0 {
		return fmt.Errorf("page inconnue : %q", name)
	}
	if len(c.MacroPages) < 2 {
		return errors.New("il ne reste qu'une page")
	}
	removed := c.MacroPages[position]
	c.MacroPages = slices.Delete(c.MacroPages, position, position+1)
	first := c.MacroPages[0]
	// La palette de la page retirée part avec elle ; si c'était la première, celle de la
	// page qui prend sa place devient celle de la première.
	if position == 0 {
		delete(c.MacroPalettes, "")
		if palette, found := c.MacroPalettes[first]; found {
			delete(c.MacroPalettes, first)
			c.MacroPalettes[""] = palette
		}
	} else {
		delete(c.MacroPalettes, removed)
	}
	for i := range c.Macros {
		switch {
		case position == 0 && c.Macros[i].Page == "":
			// Les boutons de l'ancienne première page restent sur la première page, la
			// nouvelle : ils y sont de passage, leur place d'avant n'y vaut plus.
			c.Macros[i].Cell = MacroCell{}
		case position == 0 && strings.EqualFold(c.Macros[i].Page, first):
			c.Macros[i].Page = ""
		case c.Macros[i].Page != "" && strings.EqualFold(c.Macros[i].Page, removed):
			c.Macros[i].Page, c.Macros[i].Cell = "", MacroCell{}
		}
	}
	// Une seule page, c'est un pavé sans onglets.
	if len(c.MacroPages) == 1 {
		c.MacroPages = nil
	}
	return nil
}

// setPagePalette donne une palette à une page du pavé, ou la lui retire (palette vide).
// Sans page déclarée, le nom vide désigne l'unique grille.
func (c *Config) setPagePalette(name, palette string) error {
	if !slices.Contains(macroPalettes, palette) {
		return fmt.Errorf("palette inconnue : %q", palette)
	}
	key := ""
	if name != "" {
		position := c.pageIndex(name)
		if position < 0 {
			return fmt.Errorf("page inconnue : %q", name)
		}
		if position > 0 {
			key = c.MacroPages[position]
		}
	}
	if palette == "" {
		delete(c.MacroPalettes, key)
		return nil
	}
	if c.MacroPalettes == nil {
		c.MacroPalettes = map[string]string{}
	}
	c.MacroPalettes[key] = palette
	return nil
}
