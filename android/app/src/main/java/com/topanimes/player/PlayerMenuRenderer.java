package com.topanimes.player;

import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.text.style.TypefaceSpan;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Draws the player menus with the web player's look: the gear's cards, Qualidade, Velocidade and
 * Escala de Tela (src/components/PlayerSettingsMenu.tsx) and the "Áudio e Legendas" panel
 * (src/components/PlayerTracksPanel.tsx). It holds no rules: the Activity hands it what to show
 * (PlayerMenuComposer) and every tap goes back through PlayerMenuActions.
 */
final class PlayerMenuRenderer {
    private static final int CARD = 0xFF11151E;
    private static final int CARD_ACTIVE = 0xFF161B26;
    private static final int BORDER = 0x17FFFFFF; // white 9%
    private static final int ORANGE = 0xFFF97316;
    private static final int ORANGE_400 = 0xFFFB923C;
    private static final int ORANGE_300 = 0xFFFDBA74;
    private static final int WHITE = 0xFFFFFFFF;
    private static final int SLATE_200 = 0xFFE2E8F0;
    private static final int SLATE_300 = 0xFFCBD5E1;
    private static final int SLATE_400 = 0xFF94A3B8;
    private static final int SLATE_500 = 0xFF64748B;
    private static final int SKY_400 = 0xFF38BDF8;
    private static final int ON_ORANGE = 0xFF0B0D12;
    private static final int ACTIONS_BACKGROUND = 0xFF0E1118;
    private static final int PRESSED = 0x1FFFFFFF;
    private static final Locale PT_BR = Locale.forLanguageTag("pt-BR");

    // Pills and badges: { text, border, background }.
    private static final int[] PILL_ORANGE = { ORANGE_300, 0x59F97316, 0x1FF97316 };
    private static final int[] PILL_NEUTRAL = { SLATE_300, 0x1AFFFFFF, 0x0AFFFFFF };
    private static final int[] BADGE_ACTIVE = { ORANGE_300, 0x59F97316, 0x26F97316 };
    private static final int[] BADGE_IDLE = { SLATE_400, 0x1AFFFFFF, 0x0DFFFFFF };
    // The gear's audio label (PlayerSettingsMenu.tsx:61); rose, violet and slate stay neutral.
    private static final int[] AUDIO_EMERALD = { 0xFF6EE7B7, 0x5910B981, 0x2610B981 };
    private static final int[] AUDIO_SKY = { 0xFF7DD3FC, 0x590EA5E9, 0x260EA5E9 };
    private static final int[] AUDIO_AMBER = { 0xFFFDE68A, 0x59F59E0B, 0x26F59E0B };
    private static final int[] AUDIO_NEUTRAL = { SLATE_300, 0x26FFFFFF, 0x0FFFFFFF };
    // The panel's badges (getBadgeToneClasses): the -500 color at 40% for the border, 12% behind.
    private static final int[] TONE_EMERALD = { 0xFF34D399, 0x6610B981, 0x1F10B981 };
    private static final int[] TONE_SKY = { SKY_400, 0x660EA5E9, 0x1F0EA5E9 };
    private static final int[] TONE_AMBER = { 0xFFFCD34D, 0x66F59E0B, 0x1FF59E0B };
    private static final int[] TONE_ROSE = { 0xFFFDA4AF, 0x66F43F5E, 0x1FF43F5E };
    private static final int[] TONE_VIOLET = { 0xFFC4B5FD, 0x668B5CF6, 0x1F8B5CF6 };
    private static final int[] TONE_NEUTRAL = { SLATE_300, 0x26FFFFFF, 0x0FFFFFFF };
    private static final int[] BADGE_TORRENT = { 0xFFD8B4FE, 0x73A855F7, 0x26A855F7 };
    private static final int[] BADGE_UNAVAILABLE = { 0xFFFDA4AF, 0x59F43F5E, 0x1FF43F5E };
    private static final int[] BADGE_FORMAT = { SLATE_300, 0x26FFFFFF, 0x0DFFFFFF };
    private static final int MENU_BACKGROUND = 0xFF121620;
    private static final int MENU_BORDER = 0x26FFFFFF; // white 15%
    private static final int BUTTON_BORDER = 0x1FFFFFFF; // white 12%
    private static final int ORANGE_TINT = 0x1FF97316; // orange 12%
    private static final int ORANGE_SELECTED = 0x24F97316; // orange 14%
    private static final int CHIP_BACKGROUND = 0xFF0D1118;
    private static final int FOOTER_BUTTON = 0xFF0D1016;
    private static final char NO_BREAK = '\u00A0';
    /** Audio chips shown before "+N áudios", as on the web. */
    private static final int VISIBLE_CHIPS = 3;

    private final Activity activity;
    private final View card;
    private final View header;
    private final ImageView back;
    private final TextView title;
    private final LinearLayout headerTabs;
    private final ImageButton close;
    private final ScrollView scroll;
    private final LinearLayout items;
    /** Pinned top container under the header (Ativo strip + Filtrar/Ordenar) so they never scroll away. */
    private final LinearLayout pinnedTop;
    /** Holds the scrollable list plus any floating filter/sort dropdown anchored right under pinnedTop. */
    private final FrameLayout bodyStack;
    private final PlayerMenuActions actions;
    private final float density;
    private final Typeface semibold;
    private final Typeface medium;
    private final Typeface mono;
    private final Typeface monoRegular;
    /** Where the back arrow and the system back go; null closes the menu. */
    private String backScreen;
    private String shownScreen;

    PlayerMenuRenderer(
        Activity activity,
        View card,
        View header,
        ImageView back,
        TextView title,
        LinearLayout headerTabs,
        ImageButton close,
        ScrollView scroll,
        LinearLayout items,
        PlayerMenuActions actions
    ) {
        this.activity = activity;
        this.card = card;
        this.header = header;
        this.back = back;
        this.title = title;
        this.headerTabs = headerTabs;
        this.close = close;
        this.scroll = scroll;
        this.items = items;
        this.pinnedTop = card.findViewById(R.id.vlc_settings_pinned_top);
        this.bodyStack = card.findViewById(R.id.vlc_settings_body_stack);
        // The panel's height depends on the screen, so whether its list fits is measured.
        scroll.addOnLayoutChangeListener((v, l, t, r, b, oldL, oldT, oldR, oldB) -> v.post(this::updateScrollState));
        this.actions = actions;
        this.density = activity.getResources().getDisplayMetrics().density;
        this.medium = Typeface.create("sans-serif-medium", Typeface.NORMAL);
        this.semibold = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? Typeface.create(Typeface.DEFAULT, 600, false)
            : medium;
        this.mono = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD);
        this.monoRegular = Typeface.create(Typeface.MONOSPACE, Typeface.NORMAL);
        back.setOnClickListener(v -> {
            if (backScreen != null) actions.openScreen(backScreen);
        });
        close.setOnClickListener(v -> actions.closeMenu());
    }

    /**
     * Places the menu like the web's in full screen (PlayerMenuPlacement): its layer stops above
     * the bar's button row, so the buttons stay visible and usable, and the menu sits on the right
     * or across the width. Every menu follows its content height when items are few, and rises up
     * to the top screen margin (PlayerMenuCardLayout) when content needs more room.
     */
    void applyPlacement(PlayerMenuPlacement placement) {
        applyPlacement(placement, 0);
    }

    void applyPlacement(PlayerMenuPlacement placement, int barRowHeightPx) {
        View layer = (View) card.getParent();
        ViewGroup.MarginLayoutParams layerParams = (ViewGroup.MarginLayoutParams) layer.getLayoutParams();
        int desiredBottomMargin = Math.max(dp(PlayerMenuPlacement.BAR_ROW_DP), barRowHeightPx);
        if (layerParams.bottomMargin != desiredBottomMargin) {
            layerParams.bottomMargin = desiredBottomMargin;
            layer.setLayoutParams(layerParams);
        }

        ViewGroup.LayoutParams current = card.getLayoutParams();
        FrameLayout.LayoutParams lp = current instanceof FrameLayout.LayoutParams
            ? (FrameLayout.LayoutParams) current
            : new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        int margin = dp(placement.marginDp);
        lp.width = dp(placement.widthDp);
        lp.height = placement.fixedHeight ? dp(placement.maxHeightDp) : ViewGroup.LayoutParams.WRAP_CONTENT;
        lp.gravity = Gravity.BOTTOM | (placement.alignRight ? Gravity.END : Gravity.CENTER_HORIZONTAL);
        lp.setMarginStart(margin);
        lp.setMarginEnd(margin);
        // Above a menu that follows its content: allows rising up to marginDp from the top edge.
        lp.topMargin = dp(placement.topInsetDp());
        lp.bottomMargin = dp(PlayerMenuPlacement.GAP_DP);
        card.setLayoutParams(lp);

        ViewGroup.LayoutParams scrollParams = scroll.getLayoutParams();
        if (scrollParams != null) {
            scrollParams.height = ViewGroup.LayoutParams.WRAP_CONTENT;
            scroll.setLayoutParams(scrollParams);
        }
    }

    void showMain(PlayerMenuComposer.MainView view) {
        begin("main", "Configurações", null);
        LinearLayout cards = column(6);
        // The bar's buttons that did not fit, in the bar's order (PlayerBarButtons.Tier); a choice
        // with its own button on the bar is not repeated here.
        if (view.showQualityCard) {
            cards.addView(navCard(
                R.drawable.ic_menu_sliders, ORANGE_400, 0x24F97316,
                "Qualidade", view.qualitySummary,
                pill(view.qualityLabel, PILL_ORANGE, 11f, mono),
                () -> actions.openScreen("quality")
            ));
        }
        if (view.showSubtitlesCard) {
            cards.addView(navCard(
                R.drawable.ic_player_subtitle_lines, SKY_400, 0x240EA5E9,
                "Legendas", "",
                pill(view.subtitleLabel, view.subtitlesOn ? PILL_ORANGE : PILL_NEUTRAL, 11f, view.subtitlesOn ? mono : medium),
                () -> actions.openScreen("tracks:subs")
            ));
        }
        if (view.showAudioCard) {
            cards.addView(navCard(
                R.drawable.ic_menu_languages, SKY_400, 0x240EA5E9,
                "Áudio", view.audioSummary,
                pill(view.audioLabel.toUpperCase(PT_BR), audioColors(view.audioTone), 10.5f, mono),
                () -> actions.openScreen("tracks:audio")
            ));
        }
        cards.addView(navCard(
            R.drawable.ic_menu_gauge, SLATE_300, 0x0FFFFFFF,
            "Velocidade", "",
            pill(view.speedLabel, view.speedChanged ? PILL_ORANGE : PILL_NEUTRAL, 11f, mono),
            () -> actions.openScreen("speed")
        ));
        TextView scaleLabel = pill(view.scaleLabel, view.scaleChanged ? PILL_ORANGE : PILL_NEUTRAL, 11f, medium);
        scaleLabel.setMaxWidth(dp(130));
        cards.addView(navCard(
            R.drawable.ic_menu_maximize, SLATE_300, 0x0FFFFFFF,
            "Escala de Tela", "", scaleLabel,
            () -> actions.openScreen("scale")
        ));
        items.addView(cards);

        LinearLayout block = new LinearLayout(activity);
        block.setOrientation(LinearLayout.VERTICAL);
        block.setBackground(surface(ACTIONS_BACKGROUND, 0x14FFFFFF, 12, false));
        block.setClipToOutline(true);
        if (view.showRestart) {
            addActionRow(block, R.drawable.ic_menu_rotate_ccw, "Reiniciar do início", "", actions::restartFromBeginning);
        }
        addActionRow(
            block,
            R.drawable.ic_menu_screen_rotation,
            "Girar tela",
            view.landscape ? "Paisagem" : "Retrato",
            actions::toggleOrientation
        );
        LinearLayout.LayoutParams blockParams = matchWidth();
        blockParams.topMargin = dp(10);
        items.addView(block, blockParams);
    }

    void showQuality(PlayerMenuComposer.QualityView view, boolean canGoBack) {
        begin("quality", "Qualidade", canGoBack ? "main" : null);
        LinearLayout list = column(6);
        for (PlayerMenuModel.QualityOption option : view.options) {
            list.addView(option.readOnly
                ? singleQuality(option)
                : qualityOption(option, option.streamIndex == view.activeStreamIndex));
        }
        items.addView(list);
    }

    void showSpeed(float[] options, float current, boolean canGoBack) {
        begin("speed", "Velocidade", canGoBack ? "main" : null);
        final int columns = PlayerSpeeds.COLUMNS;
        LinearLayout grid = column(6);
        LinearLayout line = null;
        for (int i = 0; i < options.length; i++) {
            if (i % columns == 0) {
                line = row(6);
                grid.addView(line);
            }
            float speed = options[i];
            line.addView(
                speedCell(speed, Math.abs(speed - current) < 0.01f),
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            );
        }
        // Keeps the cells of a short last line one column wide.
        for (int i = options.length % columns; line != null && i > 0 && i < columns; i++) {
            line.addView(new View(activity), spacer());
        }
        items.addView(grid);
    }

    /** Without a model, modes carry SCALE_LABELS and no description. */
    void showScale(List<PlayerMenuModel.ScaleMode> modes, int currentIndex, boolean canGoBack) {
        begin("scale", "Escala de Tela", canGoBack ? "main" : null);
        LinearLayout list = column(6);
        for (PlayerMenuModel.ScaleMode mode : modes) {
            boolean active = mode.index == currentIndex;
            LinearLayout option = optionRow(active, 46, true);
            LinearLayout texts = new LinearLayout(activity);
            texts.setOrientation(LinearLayout.VERTICAL);
            texts.addView(text(mode.label, 12.5f, WHITE, semibold, 1));
            if (!mode.description.isEmpty()) {
                texts.addView(text(mode.description, 11f, SLATE_400, Typeface.DEFAULT, 2), topMargin(2));
            }
            option.addView(texts, weighted());
            if (active) option.addView(check(), checkParams());
            int index = mode.index;
            option.setOnClickListener(v -> actions.selectScale(index));
            list.addView(option);
        }
        items.addView(list);
    }

    /**
     * The Áudio or the Legendas panel, like the web's: each bar button opens its own section, with
     * its name as the title and no tabs. Only its first row stays put: back (when it was opened from
     * the gear), the title and close. The "Ativo" strip, the filter and sort row, the list and the
     * Android-only items at the end scroll together. The audio outputs (AUDIO_OUTPUT_IDS and
     * AUDIO_OUTPUT_LABELS) belong to the Activity, which passes them in.
     */
    void showTracks(
        PlayerMenuComposer.AudioTabView audio,
        PlayerMenuComposer.SubtitleTabView subs,
        PlayerMenuComposer.StripView strip,
        PlayerMenuUiState ui,
        boolean canGoBack,
        String[] outputIds,
        String[] outputLabels,
        String activeOutput
    ) {
        boolean audioTab = !"subs".equals(ui.tab);
        begin(audioTab ? "tracks:audio" : "tracks:subs", audioTab ? "Áudio" : "Legendas", canGoBack ? "main" : null);

        View active = activeStrip(strip, ui);
        if (active != null) addPinnedSection(active);
        if (audioTab) {
            drawAudioTab(audio, ui, outputIds, outputLabels, activeOutput);
        } else {
            drawSubtitleTab(subs, ui);
        }
        if (pinnedTop != null && pinnedTop.getChildCount() > 0) {
            pinnedTop.setVisibility(View.VISIBLE);
        }
        updateScrollState();
    }

    /**
     * While the list does not fit: room at its end for the scroll bar (drawn there, at the list's
     * edge, by scrollbarStyle outsideOverlay) so the scroll bar never overlaps the cards.
     */
    private void updateScrollState() {
        View content = scroll.getChildAt(0);
        int room = scroll.getHeight() - scroll.getPaddingTop() - scroll.getPaddingBottom();
        boolean overflows = content != null && PlayerMenuPlacement.overflows(content.getHeight(), room);
        int end = dp(PlayerMenuPlacement.scrollBarGutterDp(overflows));
        if (scroll.getPaddingEnd() != end) {
            scroll.setPaddingRelative(scroll.getPaddingStart(), scroll.getPaddingTop(), end, scroll.getPaddingBottom());
        }
    }

    /**
     * For the screens the Activity still draws itself (Transmitir para TV): the header gets the
     * back arrow when backTarget is set and the caller writes the title and the rows.
     */
    void showLegacy(String screen, String backTarget) {
        prepare(screen, backTarget);
        back.setContentDescription("Voltar");
        close.setContentDescription("Fechar");
    }

    /** The system back does what the back arrow does, or closes the menu. */
    void goBack() {
        if (backScreen != null) {
            actions.openScreen(backScreen);
        } else {
            actions.closeMenu();
        }
    }

    /** The next screen shown starts at the top. */
    void onMenuClosed() {
        shownScreen = null;
        clearFloatingDropdown();
    }

    // --- pieces ---

    private void begin(String screen, String titleText, String backTarget) {
        prepare(screen, backTarget);
        title.setText(titleText);
        back.setContentDescription("Voltar para configurações");
        close.setContentDescription(
            "main".equals(screen) ? "Fechar configurações" : "Fechar " + titleText.toLowerCase(PT_BR)
        );
    }

    private void prepare(String screen, String backTarget) {
        header.setVisibility(View.VISIBLE);
        title.setVisibility(View.VISIBLE);
        headerTabs.removeAllViews();
        headerTabs.setVisibility(View.GONE);
        backScreen = backTarget;
        back.setVisibility(backTarget != null ? View.VISIBLE : View.GONE);
        if (pinnedTop != null) {
            pinnedTop.removeAllViews();
            pinnedTop.setVisibility(View.GONE);
        }
        clearFloatingDropdown();
        items.removeAllViews();
        if (!screen.equals(shownScreen)) scroll.scrollTo(0, 0);
        shownScreen = screen;
    }

    private void addPinnedSection(View section) {
        if (pinnedTop == null) {
            addSection(section);
            return;
        }
        LinearLayout.LayoutParams params = matchWidth();
        if (pinnedTop.getChildCount() > 0) {
            params.topMargin = dp(8);
        }
        params.bottomMargin = dp(8);
        if (pinnedTop.getChildCount() > 0) {
            // Keep tight 8 dp spacing between pinned items and 8 dp below the last pinned item.
            View prev = pinnedTop.getChildAt(pinnedTop.getChildCount() - 1);
            if (prev.getLayoutParams() instanceof LinearLayout.LayoutParams) {
                ((LinearLayout.LayoutParams) prev.getLayoutParams()).bottomMargin = 0;
            }
        }
        pinnedTop.addView(section, params);
    }

    private void clearFloatingDropdown() {
        if (bodyStack == null) return;
        for (int i = bodyStack.getChildCount() - 1; i >= 0; i--) {
            View child = bodyStack.getChildAt(i);
            if (child != scroll) {
                bodyStack.removeViewAt(i);
            }
        }
    }

    /** Anchors the open filter or sort dropdown directly over the scrollable list under the pinned toolbar. */
    private void showFloatingDropdown(View menu, boolean alignEnd, int widthDp, PlayerMenuUiState ui) {
        if (menu == null || bodyStack == null) return;
        View outside = new View(activity);
        outside.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        closesMenu(outside, ui);
        bodyStack.addView(outside, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        ScrollView menuScroll = new ScrollView(activity);
        menuScroll.setVerticalScrollBarEnabled(true);
        menuScroll.setScrollbarFadingEnabled(false);
        menuScroll.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        menuScroll.addView(menu, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        FrameLayout.LayoutParams mlp = new FrameLayout.LayoutParams(
            dp(widthDp),
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | (alignEnd ? Gravity.END : Gravity.START)
        );
        bodyStack.addView(menuScroll, mlp);
    }

    private View navCard(
        int icon,
        int iconColor,
        int iconBackground,
        String titleText,
        String summary,
        TextView label,
        Runnable onTap
    ) {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        boolean hasSummary = summary != null && !summary.isEmpty();
        row.setMinimumHeight(dp(hasSummary ? 46 : 44));
        row.setPadding(dp(12), dp(8), dp(12), dp(8));
        row.setBackground(surface(CARD, BORDER, 12, true));

        FrameLayout iconBox = new FrameLayout(activity);
        iconBox.setBackground(surface(iconBackground, 0, 8, false));
        iconBox.addView(icon(icon, iconColor), new FrameLayout.LayoutParams(dp(14), dp(14), Gravity.CENTER));
        row.addView(iconBox, new LinearLayout.LayoutParams(dp(28), dp(28)));

        LinearLayout texts = new LinearLayout(activity);
        texts.setOrientation(LinearLayout.VERTICAL);
        texts.addView(text(titleText, 12.5f, WHITE, semibold, 1));
        if (hasSummary) {
            texts.addView(text(summary, 11f, SLATE_400, Typeface.DEFAULT, 1), topMargin(2));
        }
        LinearLayout.LayoutParams textParams = weighted();
        textParams.setMarginStart(dp(10));
        row.addView(texts, textParams);

        if (label.getText().length() > 0) {
            LinearLayout.LayoutParams labelParams = wrap();
            labelParams.setMarginStart(dp(10));
            row.addView(label, labelParams);
        }
        LinearLayout.LayoutParams chevronParams = new LinearLayout.LayoutParams(dp(14), dp(14));
        chevronParams.setMarginStart(dp(6));
        row.addView(icon(R.drawable.ic_menu_chevron_right, SLATE_500), chevronParams);
        row.setOnClickListener(v -> onTap.run());
        return row;
    }

    private void addActionRow(LinearLayout block, int icon, String label, String detail, Runnable onTap) {
        if (block.getChildCount() > 0) {
            View divider = new View(activity);
            divider.setBackgroundColor(0x0FFFFFFF);
            block.addView(divider, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, dp(1))));
        }
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(40));
        row.setPadding(dp(12), dp(8), dp(12), dp(8));
        row.setBackground(new RippleDrawable(ColorStateList.valueOf(PRESSED), null, new ColorDrawable(Color.WHITE)));
        row.addView(icon(icon, SLATE_400), new LinearLayout.LayoutParams(dp(14), dp(14)));
        LinearLayout.LayoutParams labelParams = weighted();
        labelParams.setMarginStart(dp(10));
        row.addView(text(label, 12f, SLATE_200, medium, 1), labelParams);
        if (!detail.isEmpty()) {
            LinearLayout.LayoutParams detailParams = wrap();
            detailParams.setMarginStart(dp(8));
            row.addView(text(detail, 11f, SLATE_400, Typeface.DEFAULT, 1), detailParams);
        }
        row.setOnClickListener(v -> onTap.run());
        block.addView(row, matchWidth());
    }

    private View qualityOption(PlayerMenuModel.QualityOption option, boolean active) {
        LinearLayout row = optionRow(active, 44, true);
        LinearLayout labels = row(8);
        labels.setGravity(Gravity.CENTER_VERTICAL);
        labels.addView(text(option.label, 13f, active ? WHITE : SLATE_200, mono, 1));
        if (!option.tierBadge.isEmpty()) {
            labels.addView(badge(option.tierBadge, active ? BADGE_ACTIVE : BADGE_IDLE));
        }
        row.addView(labels, weighted());
        if (active) row.addView(check(), checkParams());
        int index = option.streamIndex;
        row.setOnClickListener(v -> actions.selectStream(index));
        return row;
    }

    /** The only quality of the server: no tap, always checked. */
    private View singleQuality(PlayerMenuModel.QualityOption option) {
        LinearLayout row = optionRow(true, 48, false);
        LinearLayout texts = new LinearLayout(activity);
        texts.setOrientation(LinearLayout.VERTICAL);
        LinearLayout labels = row(6);
        labels.setGravity(Gravity.CENTER_VERTICAL);
        labels.addView(text(option.label, 13f, WHITE, mono, 1));
        if (!option.tierBadge.isEmpty()) labels.addView(badge(option.tierBadge, BADGE_ACTIVE));
        texts.addView(labels);
        texts.addView(text("Qualidade única disponível neste servidor", 11f, SLATE_400, Typeface.DEFAULT, 2), topMargin(2));
        row.addView(texts, weighted());
        row.addView(check(), checkParams());
        return row;
    }

    private View speedCell(float speed, boolean active) {
        LinearLayout cell = new LinearLayout(activity);
        cell.setOrientation(LinearLayout.VERTICAL);
        cell.setGravity(Gravity.CENTER);
        cell.setMinimumHeight(dp(44));
        cell.setPadding(dp(8), dp(6), dp(8), dp(6));
        cell.setBackground(surface(active ? ORANGE : CARD, active ? ORANGE : BORDER, 12, true));
        cell.addView(text(speedText(speed), 12f, active ? ON_ORANGE : SLATE_200, mono, 1), wrap());
        if (Math.abs(speed - 1f) < 0.001f) {
            cell.addView(text("Normal", 9.5f, active ? 0xCC0B0D12 : SLATE_400, medium, 1), wrap());
        }
        cell.setOnClickListener(v -> actions.selectSpeed(speed));
        return cell;
    }

    /** The web's `${speed}×`: "1×", "0.75×", "2×". */
    static String speedText(float speed) {
        if (speed == Math.rint(speed)) return ((int) speed) + "×";
        return Float.toString(speed) + "×";
    }

    // --- the Áudio and Legendas panels ---

    /** "Ativo: servidor · áudio · Leg: legenda"; empty parts of the simple version are left out. */
    private View activeStrip(PlayerMenuComposer.StripView strip, PlayerMenuUiState ui) {
        List<String> parts = new ArrayList<>();
        if (!strip.server.isEmpty()) parts.add(strip.server);
        if (!strip.audio.isEmpty()) parts.add(strip.audio);
        if (!strip.subtitle.isEmpty()) parts.add("Leg: " + strip.subtitle);
        if (parts.isEmpty()) return null;
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.HORIZONTAL);
        box.setPadding(dp(10), dp(6), dp(10), dp(6));
        box.setBackground(surface(0x12F97316, 0x4DF97316, 8, false));
        LinearLayout.LayoutParams playParams = new LinearLayout.LayoutParams(dp(12), dp(12));
        playParams.topMargin = dp(2);
        box.addView(icon(R.drawable.ic_menu_play, ORANGE), playParams);
        SpannableStringBuilder line = new SpannableStringBuilder();
        appendStyled(line, "Ativo:", ORANGE_400, semibold);
        line.append(' ').append(TextUtils.join(" · ", parts));
        LinearLayout.LayoutParams textParams = weighted();
        textParams.setMarginStart(dp(6));
        box.addView(text(line, 11.5f, SLATE_200, Typeface.DEFAULT, 4), textParams);
        closesMenu(box, ui);
        return box;
    }

    private void drawAudioTab(
        PlayerMenuComposer.AudioTabView audio,
        PlayerMenuUiState ui,
        String[] outputIds,
        String[] outputLabels,
        String activeOutput
    ) {
        boolean filterOpen = audio.showFilter && "audio-filter".equals(ui.openMenu);
        boolean sortOpen = audio.showSort && audio.sortIsDropdown && "audio-sort".equals(ui.openMenu);
        if (!filterOpen && !sortOpen) ui.openMenu = null;
        if (audio.showFilter || audio.showSort) {
            LinearLayout toolbar = toolbar(ui);
            if (audio.showFilter) {
                addFilterButtons(toolbar, audio.filterButtonLabel, ui.audioFilters, filterOpen, "audio-filter", "Limpar filtros de áudio", ui);
            }
            // Height must be 0px (not WRAP_CONTENT): View.getDefaultSize expands WRAP_CONTENT to full AT_MOST height!
            toolbar.addView(new View(activity), spacer());
            if (audio.showSort) {
                LinearLayout.LayoutParams sortParams = wrap();
                sortParams.setMarginStart(dp(8));
                toolbar.addView(sortButton(audio, ui, sortOpen), sortParams);
            }
            addPinnedSection(toolbar);
        }

        LinearLayout list = column(8);
        if (!audio.cards.isEmpty()) {
            for (PlayerMenuComposer.CardView card : audio.cards) list.addView(audioCard(card, ui));
        } else if (!ui.audioFilters.isEmpty() && audio.totalCount > 0) {
            list.addView(noMatch("Nenhum servidor corresponde aos filtros selecionados.", ui.audioFilters));
        } else if (!audio.embeddedTracks.isEmpty()) {
            LinearLayout tracks = column(6);
            for (PlayerMenuComposer.ChipView track : audio.embeddedTracks) tracks.addView(trackRow(track));
            list.addView(tracks);
        } else {
            list.addView(note("Áudio padrão do vídeo."));
        }
        addAudioOutputs(list, outputIds, outputLabels, activeOutput);

        View menu = null;
        if (filterOpen) {
            menu = audio.nothingToFilter.isEmpty()
                ? filterMenu(audio.filterSet, ui.audioFilters, ui.audioCombine, true, ui)
                : nothingToFilterMenu(audio.nothingToFilter);
        }
        if (sortOpen) menu = sortMenu(audio.sortModes, audio.sortMode, ui);
        addSection(list);
        if (menu != null) {
            showFloatingDropdown(menu, sortOpen, sortOpen ? 225 : 235, ui);
        }
    }

    private void drawSubtitleTab(PlayerMenuComposer.SubtitleTabView subs, PlayerMenuUiState ui) {
        boolean filterOpen = subs.showFilter && "sub-filter".equals(ui.openMenu);
        if (!filterOpen) ui.openMenu = null;
        if (subs.showFilter) {
            LinearLayout toolbar = toolbar(ui);
            addFilterButtons(toolbar, subs.filterButtonLabel, ui.subFilters, filterOpen, "sub-filter", "Limpar filtros de legendas", ui);
            addPinnedSection(toolbar);
        }

        LinearLayout list = column(8);
        list.addView(subtitlesOffRow(subs.offActive));
        int visible = subs.priority.size() + subs.others.size();
        if (ui.subFilters.isEmpty() && !subs.priority.isEmpty() && !subs.others.isEmpty()) {
            list.addView(sectionLabel("Seu idioma (prioridade)", 4));
            for (PlayerMenuComposer.SubtitleView sub : subs.priority) list.addView(subtitleCard(sub));
            list.addView(sectionLabel("Outros idiomas (" + subs.others.size() + ")", 8));
            for (PlayerMenuComposer.SubtitleView sub : subs.others) list.addView(subtitleCard(sub));
        } else if (visible > 0) {
            for (PlayerMenuComposer.SubtitleView sub : subs.priority) list.addView(subtitleCard(sub));
            for (PlayerMenuComposer.SubtitleView sub : subs.others) list.addView(subtitleCard(sub));
        } else if (!ui.subFilters.isEmpty() && subs.totalCount > 0) {
            list.addView(noMatch("Nenhuma legenda corresponde aos filtros selecionados.", ui.subFilters));
        }
        if (subs.totalCount == 0) {
            TextView none = text("Nenhuma faixa de legenda separada disponível neste servidor.", 11.5f, SLATE_500, Typeface.DEFAULT, 3);
            none.setPadding(dp(4), dp(2), dp(4), 0);
            list.addView(none);
        }
        list.addView(line(0x1AFFFFFF), lineParams(4));
        list.addView(localSubtitleButton());

        View menu = null;
        if (filterOpen) {
            menu = subs.nothingToFilter.isEmpty()
                ? filterMenu(subs.filterSet, ui.subFilters, ui.subCombine, false, ui)
                : nothingToFilterMenu(subs.nothingToFilter);
        }
        addSection(list);
        if (menu != null) {
            showFloatingDropdown(menu, false, 235, ui);
        }
    }

    private LinearLayout toolbar(PlayerMenuUiState ui) {
        LinearLayout toolbar = new LinearLayout(activity);
        toolbar.setOrientation(LinearLayout.HORIZONTAL);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        closesMenu(toolbar, ui);
        return toolbar;
    }

    private void addFilterButtons(
        LinearLayout toolbar,
        String label,
        List<String> selected,
        boolean open,
        String menuId,
        String clearDescription,
        PlayerMenuUiState ui
    ) {
        boolean filtered = !selected.isEmpty();
        LinearLayout button = toolbarButton(R.drawable.ic_menu_filter, label, filtered || open, true, open);
        button.setOnClickListener(v -> {
            ui.openMenu = open ? null : menuId;
            actions.onMenuUiChanged();
        });
        toolbar.addView(button, wrap());
        if (!filtered) return;
        FrameLayout clear = new FrameLayout(activity);
        clear.setBackground(surface(CARD, BUTTON_BORDER, 8, true));
        clear.setContentDescription(clearDescription);
        clear.addView(icon(R.drawable.ic_player_close, SLATE_400), new FrameLayout.LayoutParams(dp(14), dp(14), Gravity.CENTER));
        clear.setOnClickListener(v -> {
            selected.clear();
            actions.onMenuUiChanged();
        });
        LinearLayout.LayoutParams clearParams = new LinearLayout.LayoutParams(dp(28), dp(28));
        clearParams.setMarginStart(dp(6));
        toolbar.addView(clear, clearParams);
    }

    private LinearLayout toolbarButton(int iconRes, String label, boolean highlighted, boolean chevron, boolean open) {
        int color = highlighted ? ORANGE_400 : SLATE_200;
        LinearLayout button = new LinearLayout(activity);
        button.setOrientation(LinearLayout.HORIZONTAL);
        button.setGravity(Gravity.CENTER_VERTICAL);
        button.setMinimumHeight(dp(32));
        button.setPadding(dp(10), dp(4), dp(10), dp(4));
        button.setBackground(highlighted ? surface(ORANGE_TINT, ORANGE, 8, true) : surface(CARD, BUTTON_BORDER, 8, true));
        button.addView(icon(iconRes, color), new LinearLayout.LayoutParams(dp(14), dp(14)));
        TextView text = text(label, 11.5f, color, highlighted ? semibold : medium, 1);
        text.setMaxWidth(dp(170));
        LinearLayout.LayoutParams textParams = wrap();
        textParams.setMarginStart(dp(6));
        button.addView(text, textParams);
        if (chevron) {
            ImageView arrow = icon(R.drawable.ic_menu_chevron_down, color);
            arrow.setRotation(open ? 180f : 0f);
            LinearLayout.LayoutParams arrowParams = new LinearLayout.LayoutParams(dp(14), dp(14));
            arrowParams.setMarginStart(dp(6));
            button.addView(arrow, arrowParams);
        }
        return button;
    }

    private View sortButton(PlayerMenuComposer.AudioTabView audio, PlayerMenuUiState ui, boolean open) {
        String mode = audio.sortMode;
        int iconRes = "quality-asc".equals(mode)
            ? R.drawable.ic_menu_sort_asc
            : "seeds".equals(mode) ? R.drawable.ic_menu_arrow_up_down : R.drawable.ic_menu_sort_desc;
        boolean highlighted = !PlayerMenuComposer.DEFAULT_SORT_MODE.equals(mode) || open;
        LinearLayout button = toolbarButton(iconRes, sortModeLabel(audio.sortModes, mode), highlighted, audio.sortIsDropdown, open);
        button.setContentDescription(sortDescription(mode, audio.sortIsDropdown));
        button.setOnClickListener(v -> {
            if (audio.sortIsDropdown) {
                ui.openMenu = open ? null : "audio-sort";
            } else {
                ui.openMenu = null;
                ui.toggleSortDirection();
            }
            actions.onMenuUiChanged();
        });
        return button;
    }

    private static String sortModeLabel(List<PlayerMenuModel.SortMode> modes, String id) {
        for (PlayerMenuModel.SortMode mode : modes) {
            if (mode.id.equals(id)) return mode.label;
        }
        return modes.isEmpty() ? "" : modes.get(0).label;
    }

    /** What TalkBack says for the sort button (the web's getSortLabel, with "toque" for "clique"). */
    private static String sortDescription(String mode, boolean dropdown) {
        if (!dropdown) {
            return "quality-asc".equals(mode)
                ? "Ordenado por menor qualidade (crescente) — toque para maior qualidade"
                : "Ordenado por maior qualidade (decrescente) — toque para menor qualidade";
        }
        if ("quality-asc".equals(mode)) return "Ordenado por menor qualidade — toque para alterar";
        if ("seeds".equals(mode)) return "Ordenado por mais seeds — toque para alterar";
        return "Ordenado por maior qualidade — toque para alterar";
    }

    /**
     * The list with the open filter or sort menu over its top. A tap beside the menu only closes
     * it: nothing under it is chosen by accident.
     */
    private View withMenu(LinearLayout list, View menu, boolean alignEnd, int widthDp, PlayerMenuUiState ui) {
        if (menu == null) return list;
        FrameLayout stack = new FrameLayout(activity);
        stack.addView(list, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        View outside = new View(activity);
        outside.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        closesMenu(outside, ui);
        stack.addView(outside, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        stack.addView(menu, new FrameLayout.LayoutParams(
            dp(widthDp),
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | (alignEnd ? Gravity.END : Gravity.START)
        ));
        return stack;
    }

    /** While a filter or sort menu is open, a tap on this view only closes the menu. */
    private void closesMenu(View view, PlayerMenuUiState ui) {
        if (ui.openMenu == null) return;
        view.setOnClickListener(v -> {
            ui.openMenu = null;
            actions.onMenuUiChanged();
        });
    }

    private LinearLayout menuBox(int paddingDp) {
        LinearLayout menu = new LinearLayout(activity);
        menu.setOrientation(LinearLayout.VERTICAL);
        menu.setPadding(dp(paddingDp), dp(paddingDp), dp(paddingDp), dp(paddingDp));
        menu.setBackground(surface(MENU_BACKGROUND, MENU_BORDER, 12, false));
        menu.setClipToOutline(true);
        menu.setElevation(dp(12));
        // A tap inside the menu, between its options, never reaches the list under it.
        menu.setClickable(true);
        return menu;
    }

    /**
     * The Filtrar list with no option: why, in its place (the web's describeNothingToFilter text),
     * so the button never seems to lead nowhere. Read aloud when it opens.
     */
    private View nothingToFilterMenu(String message) {
        LinearLayout menu = menuBox(0);
        TextView text = text(message, 11.5f, SLATE_300, Typeface.DEFAULT, 4);
        text.setPadding(dp(12), dp(10), dp(12), dp(10));
        text.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        menu.addView(text);
        return menu;
    }

    /**
     * The web's filter menu: "Combinar filtros" with its switch on top, "Todos" and then the
     * filters by group, and "Limpar"/"Concluir" while combining. A quick pick closes the menu.
     */
    private View filterMenu(
        PlayerMenuModel.FilterSet filterSet,
        List<String> selected,
        boolean combine,
        boolean audioTab,
        PlayerMenuUiState ui
    ) {
        LinearLayout menu = menuBox(0);
        LinearLayout head = new LinearLayout(activity);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.setPadding(dp(12), dp(8), dp(12), dp(8));
        LinearLayout texts = new LinearLayout(activity);
        texts.setOrientation(LinearLayout.VERTICAL);
        texts.addView(text("Combinar filtros", 11.5f, WHITE, semibold, 1));
        texts.addView(
            text(combine ? "Vários filtros juntos" : "Seleção rápida (1 toque)", 10.5f, SLATE_400, Typeface.DEFAULT, 1),
            topMargin(2)
        );
        head.addView(texts, weighted());
        View toggle = combineSwitch(combine);
        toggle.setContentDescription(audioTab ? "Combinar filtros de áudio" : "Combinar filtros de legendas");
        toggle.setOnClickListener(v -> {
            if (audioTab) {
                ui.audioCombine = !combine;
            } else {
                ui.subCombine = !combine;
            }
            if (combine) PlayerMenuUiState.keepLastFilter(selected);
            actions.onMenuUiChanged();
        });
        LinearLayout.LayoutParams toggleParams = new LinearLayout.LayoutParams(dp(36), dp(20));
        toggleParams.setMarginStart(dp(8));
        head.addView(toggle, toggleParams);
        menu.addView(head, matchWidth());
        menu.addView(line(0x1AFFFFFF), lineParams(0));

        LinearLayout options = new LinearLayout(activity);
        options.setOrientation(LinearLayout.VERTICAL);
        options.setPadding(dp(6), dp(6), dp(6), dp(6));
        if (filterSet.allChip != null) {
            options.addView(filterOption(filterSet.allChip, selected.isEmpty(), selected, combine, ui), matchWidth());
        }
        String group = null;
        LinearLayout groupBox = null;
        for (PlayerMenuModel.Filter filter : filterSet.filters) {
            if (groupBox == null || !filter.group.equals(group)) {
                group = filter.group;
                if (options.getChildCount() > 0) options.addView(line(0x14FFFFFF), lineParams(6));
                groupBox = column(2);
                String groupTitle = filterGroupLabel(group);
                if (!groupTitle.isEmpty()) {
                    TextView label = text(groupTitle.toUpperCase(PT_BR), 10f, SLATE_500, semibold, 1);
                    label.setLetterSpacing(0.05f);
                    label.setPadding(dp(10), 0, dp(10), dp(2));
                    groupBox.addView(label);
                }
                LinearLayout.LayoutParams groupParams = matchWidth();
                groupParams.topMargin = options.getChildCount() > 0 ? dp(6) : 0;
                options.addView(groupBox, groupParams);
            }
            groupBox.addView(filterOption(filter, selected.contains(filter.id), selected, combine, ui));
        }
        menu.addView(options, matchWidth());

        if (combine) {
            menu.addView(line(0x1AFFFFFF), lineParams(0));
            LinearLayout footer = new LinearLayout(activity);
            footer.setOrientation(LinearLayout.HORIZONTAL);
            footer.setGravity(Gravity.CENTER_VERTICAL);
            footer.setPadding(dp(10), dp(6), dp(10), dp(6));
            TextView clear = text("Limpar", 11f, SLATE_400, medium, 1);
            clear.setPadding(dp(8), dp(4), dp(8), dp(4));
            clear.setBackground(surface(Color.TRANSPARENT, 0, 6, true));
            if (selected.isEmpty()) {
                clear.setEnabled(false);
                clear.setAlpha(0.4f);
            } else {
                clear.setOnClickListener(v -> {
                    selected.clear();
                    actions.onMenuUiChanged();
                });
            }
            footer.addView(clear, wrap());
            footer.addView(new View(activity), spacer());
            TextView done = text("Concluir", 11f, ON_ORANGE, semibold, 1);
            done.setPadding(dp(10), dp(4), dp(10), dp(4));
            done.setBackground(surface(ORANGE, 0, 6, true));
            done.setOnClickListener(v -> {
                ui.openMenu = null;
                actions.onMenuUiChanged();
            });
            footer.addView(done, wrap());
            menu.addView(footer, matchWidth());
        }
        return menu;
    }

    /** The group titles of the filter menu (groupTrackFilterChipsByCategory on the web). */
    private static String filterGroupLabel(String group) {
        switch (group == null ? "" : group) {
            case "language":
                return "Idioma";
            case "quality":
                return "Qualidade";
            case "source":
                return "Fonte";
            case "type":
                return "Tipo";
            default:
                return "";
        }
    }

    private View filterOption(
        PlayerMenuModel.Filter filter,
        boolean selected,
        List<String> selection,
        boolean combine,
        PlayerMenuUiState ui
    ) {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(34));
        row.setPadding(dp(10), dp(6), dp(10), dp(6));
        row.setBackground(surface(selected ? ORANGE_SELECTED : Color.TRANSPARENT, 0, 8, true));
        row.setSelected(selected);
        String id = filter.id;
        if (combine && !"ALL".equals(id)) {
            FrameLayout box = new FrameLayout(activity);
            box.setBackground(surface(selected ? ORANGE : Color.TRANSPARENT, selected ? ORANGE : 0x40FFFFFF, 4, false));
            if (selected) {
                box.addView(icon(R.drawable.ic_menu_check, ON_ORANGE), new FrameLayout.LayoutParams(dp(10), dp(10), Gravity.CENTER));
            }
            row.addView(box, new LinearLayout.LayoutParams(dp(14), dp(14)));
        } else {
            ImageView mark = icon(R.drawable.ic_menu_check, ORANGE);
            mark.setVisibility(selected ? View.VISIBLE : View.INVISIBLE);
            row.addView(mark, new LinearLayout.LayoutParams(dp(14), dp(14)));
        }
        LinearLayout.LayoutParams labelParams = weighted();
        labelParams.setMarginStart(dp(8));
        row.addView(text(filter.label, 12f, selected ? ORANGE_400 : SLATE_200, selected ? semibold : medium, 1), labelParams);
        TextView count = text(String.valueOf(filter.count), 11f, SLATE_400, Typeface.DEFAULT, 1);
        count.setFontFeatureSettings("tnum");
        LinearLayout.LayoutParams countParams = wrap();
        countParams.setMarginStart(dp(8));
        row.addView(count, countParams);
        row.setOnClickListener(v -> {
            PlayerMenuUiState.toggleFilter(selection, id, combine);
            if (!combine || "ALL".equals(id)) ui.openMenu = null;
            actions.onMenuUiChanged();
        });
        return row;
    }

    private View combineSwitch(boolean on) {
        FrameLayout track = new FrameLayout(activity);
        track.setBackground(surface(on ? ORANGE : 0x1AFFFFFF, on ? ORANGE : 0x26FFFFFF, 10, false));
        View knob = new View(activity);
        knob.setBackground(oval(WHITE));
        FrameLayout.LayoutParams knobParams = new FrameLayout.LayoutParams(dp(14), dp(14), Gravity.CENTER_VERTICAL | Gravity.START);
        knobParams.setMarginStart(dp(on ? 19 : 3));
        track.addView(knob, knobParams);
        track.setSelected(on);
        return track;
    }

    private View sortMenu(List<PlayerMenuModel.SortMode> modes, String current, PlayerMenuUiState ui) {
        LinearLayout menu = menuBox(6);
        for (PlayerMenuModel.SortMode mode : modes) {
            boolean selected = mode.id.equals(current);
            LinearLayout row = new LinearLayout(activity);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setPadding(dp(10), dp(8), dp(10), dp(8));
            row.setBackground(surface(selected ? ORANGE_SELECTED : Color.TRANSPARENT, 0, 8, true));
            row.setSelected(selected);
            LinearLayout texts = new LinearLayout(activity);
            texts.setOrientation(LinearLayout.VERTICAL);
            texts.addView(text(mode.label, 12f, selected ? ORANGE_400 : SLATE_200, semibold, 1));
            if (!mode.description.isEmpty()) {
                texts.addView(text(mode.description, 10.5f, SLATE_400, Typeface.DEFAULT, 2), topMargin(2));
            }
            row.addView(texts, weighted());
            if (selected) {
                LinearLayout.LayoutParams markParams = new LinearLayout.LayoutParams(dp(14), dp(14));
                markParams.setMarginStart(dp(8));
                markParams.topMargin = dp(2);
                row.addView(icon(R.drawable.ic_menu_check, ORANGE), markParams);
            }
            String id = mode.id;
            row.setOnClickListener(v -> {
                ui.sortMode = id;
                ui.openMenu = null;
                actions.onMenuUiChanged();
            });
            menu.addView(row, matchWidth());
        }
        return menu;
    }

    private View audioCard(PlayerMenuComposer.CardView view, PlayerMenuUiState ui) {
        PlayerMenuModel.Card card = view.card;
        if ((card != null && card.isTorrent) || !view.chips.isEmpty()) return audioCardWithChips(view, ui);
        boolean dim = card != null && card.unavailable && !view.active;
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(54));
        row.setPadding(dp(14), dp(10), dp(14), dp(10));
        if (view.active) {
            row.setBackground(surface(CARD_ACTIVE, ORANGE, 12, false));
        } else if (dim) {
            row.setBackground(surface(0xFF0F131B, 0x12FFFFFF, 12, true));
            row.setAlpha(0.8f);
        } else {
            row.setBackground(surface(CARD, BORDER, 12, true));
        }
        LinearLayout texts = new LinearLayout(activity);
        texts.setOrientation(LinearLayout.VERTICAL);
        PlayerMenuFlowLayout titleLine = new PlayerMenuFlowLayout(activity, dp(6), dp(4));
        titleLine.addView(text(view.title, 13f, WHITE, semibold, 3));
        if (card != null && card.singleBadge != null && !card.singleBadge.label.isEmpty()) {
            titleLine.addView(pill(card.singleBadge.label, toneColors(card.singleBadge.tone), 10.5f, medium));
        }
        if (dim) titleLine.addView(pill("Indisponível", BADGE_UNAVAILABLE, 10f, medium));
        texts.addView(titleLine, matchWidth());
        if (card != null && !card.metaLine.isEmpty()) {
            texts.addView(text(card.metaLine, 11.5f, SLATE_400, Typeface.DEFAULT, 3), topMargin(4));
        }
        row.addView(texts, weighted());
        row.setSelected(view.active);
        if (view.active) {
            row.addView(check(), checkParams());
        } else {
            // An unavailable server stays tappable, as on the web: the tap tries it.
            row.setOnClickListener(v -> run(view.action));
            if (dim) {
                row.setTooltipText(card.unavailableReason.isEmpty() ? "Servidor indisponível neste episódio" : card.unavailableReason);
            }
        }
        return row;
    }

    /** Torrent cards and cards with audio choices: details on top, then the chips. */
    private View audioCardWithChips(PlayerMenuComposer.CardView view, PlayerMenuUiState ui) {
        PlayerMenuModel.Card card = view.card;
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(14), dp(10), dp(14), dp(10));
        box.setBackground(surface(view.active ? CARD_ACTIVE : CARD, view.active ? ORANGE : BORDER, 12, false));
        box.setSelected(view.active);

        LinearLayout head = new LinearLayout(activity);
        head.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout texts = new LinearLayout(activity);
        texts.setOrientation(LinearLayout.VERTICAL);
        texts.addView(text(view.title, 13f, WHITE, semibold, 3));
        if (card != null && card.isTorrent) {
            texts.addView(torrentLine(card), matchWidthTop(6));
        } else if (card != null && !card.metaLine.isEmpty()) {
            texts.addView(text(card.metaLine, 11.5f, SLATE_400, Typeface.DEFAULT, 3), topMargin(4));
        }
        head.addView(texts, weighted());
        if (view.active && view.chips.isEmpty()) {
            LinearLayout.LayoutParams markParams = checkParams();
            markParams.topMargin = dp(2);
            head.addView(check(), markParams);
        }
        if (!view.active) {
            head.setBackground(surface(Color.TRANSPARENT, 0, 8, true));
            head.setOnClickListener(v -> run(view.action));
        }
        box.addView(head, matchWidth());

        if (view.chips.isEmpty()) return box;
        boolean several = view.chips.size() > 1;
        if (several) {
            box.addView(line(0x12FFFFFF), lineParams(10));
            box.addView(text("Escolha o áudio (1 clique):", 11f, SLATE_400, Typeface.DEFAULT, 1), matchWidthTop(8));
        }
        boolean expanded = ui.expandedCards.contains(view.nume);
        int hidden = Math.max(0, view.chips.size() - VISIBLE_CHIPS);
        List<PlayerMenuComposer.ChipView> shown = expanded || hidden == 0
            ? view.chips
            : view.chips.subList(0, VISIBLE_CHIPS);
        PlayerMenuFlowLayout chips = new PlayerMenuFlowLayout(activity, dp(6), dp(6));
        for (PlayerMenuComposer.ChipView chip : shown) chips.addView(audioChip(chip));
        if (hidden > 0) {
            TextView more = text(expanded ? "Menos" : "+" + hidden + " áudios", 12f, SLATE_300, medium, 1);
            more.setGravity(Gravity.CENTER_VERTICAL);
            more.setMinHeight(dp(32));
            more.setPadding(dp(10), dp(4), dp(10), dp(4));
            more.setBackground(surface(0x0AFFFFFF, 0x26FFFFFF, 8, true));
            String nume = view.nume;
            more.setOnClickListener(v -> {
                if (!ui.expandedCards.remove(nume)) ui.expandedCards.add(nume);
                actions.onMenuUiChanged();
            });
            chips.addView(more);
        }
        box.addView(chips, matchWidthTop(several ? 6 : 8));
        return box;
    }

    /**
     * "Torrent", size and quality, seed health in color, then the rest. Like the web's flex-wrap,
     * a line breaks between the parts, never inside one ("3 legendas" stays together).
     */
    private View torrentLine(PlayerMenuModel.Card card) {
        LinearLayout line = new LinearLayout(activity);
        line.setOrientation(LinearLayout.HORIZONTAL);
        line.addView(pill("Torrent", BADGE_TORRENT, 10.5f, medium), wrap());
        SpannableStringBuilder meta = new SpannableStringBuilder();
        if (!card.torrentMetaBeforeSeeds.isEmpty()) meta.append(joinUnbroken(card.torrentMetaBeforeSeeds));
        if (card.seedHealth != null) {
            String status = card.seedHealth.status;
            boolean healthy = "healthy".equals(status);
            if (meta.length() > 0) meta.append("  ");
            int dotStart = meta.length();
            meta.append("●");
            meta.setSpan(new ForegroundColorSpan(healthy ? 0xFF34D399 : 0xFFFBBF24), dotStart, meta.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            meta.setSpan(new RelativeSizeSpan(0.6f), dotStart, meta.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            meta.append(NO_BREAK);
            appendStyled(meta, unbroken(card.seedHealth.label), healthy ? 0xFF34D399 : 0xFFFCD34D, "slow".equals(status) ? semibold : medium);
        }
        if (!card.torrentMetaAfterSeeds.isEmpty()) {
            if (meta.length() > 0) meta.append("  ");
            meta.append("·").append(NO_BREAK).append(joinUnbroken(card.torrentMetaAfterSeeds));
        }
        if (meta.length() > 0) {
            TextView text = text(meta, 11.5f, SLATE_400, Typeface.DEFAULT, 3);
            text.setFontFeatureSettings("tnum");
            LinearLayout.LayoutParams textParams = weighted();
            textParams.setMarginStart(dp(8));
            textParams.topMargin = dp(1);
            line.addView(text, textParams);
        }
        return line;
    }

    private View audioChip(PlayerMenuComposer.ChipView chip) {
        boolean tappable = chip.action != null && !"none".equals(chip.action.kind);
        LinearLayout view = new LinearLayout(activity);
        view.setOrientation(LinearLayout.HORIZONTAL);
        view.setGravity(Gravity.CENTER_VERTICAL);
        view.setMinimumHeight(dp(32));
        view.setPadding(dp(10), dp(4), dp(10), dp(4));
        view.setBackground(chip.active
            ? surface(ORANGE, ORANGE, 8, tappable)
            : surface(CHIP_BACKGROUND, BUTTON_BORDER, 8, tappable));
        if (chip.active) {
            view.addView(icon(R.drawable.ic_menu_check, ON_ORANGE), new LinearLayout.LayoutParams(dp(14), dp(14)));
        } else {
            View dot = new View(activity);
            dot.setBackground(oval(dotColor(chip.tone)));
            view.addView(dot, new LinearLayout.LayoutParams(dp(8), dp(8)));
        }
        LinearLayout.LayoutParams labelParams = wrap();
        labelParams.setMarginStart(dp(6));
        view.addView(text(chip.label, 12f, chip.active ? ON_ORANGE : SLATE_200, chip.active ? semibold : medium, 2), labelParams);
        view.setSelected(chip.active);
        if (tappable) view.setOnClickListener(v -> run(chip.action));
        return view;
    }

    /** One of the playing server's tracks, when there are no server cards. */
    private View trackRow(PlayerMenuComposer.ChipView track) {
        LinearLayout row = listRow(track.active, 46);
        row.addView(text(track.label, 13f, track.active ? WHITE : SLATE_200, semibold, 3), weighted());
        if (track.active) row.addView(check(), checkParams());
        row.setOnClickListener(v -> run(track.action));
        return row;
    }

    private View subtitlesOffRow(boolean active) {
        LinearLayout row = listRow(active, 46);
        row.addView(text("Desativadas", 13f, active ? WHITE : SLATE_200, semibold, 1), weighted());
        LinearLayout.LayoutParams noneParams = wrap();
        noneParams.setMarginStart(dp(8));
        row.addView(text(PlayerMenuComposer.NO_SUBTITLE_LABEL, 11.5f, SLATE_400, Typeface.DEFAULT, 1), noneParams);
        if (active) row.addView(check(), checkParams());
        row.setOnClickListener(v -> actions.selectSubtitleTrack(-1));
        return row;
    }

    private View subtitleCard(PlayerMenuComposer.SubtitleView sub) {
        LinearLayout row = listRow(sub.active, 52);
        LinearLayout texts = new LinearLayout(activity);
        texts.setOrientation(LinearLayout.VERTICAL);
        PlayerMenuFlowLayout titleLine = new PlayerMenuFlowLayout(activity, dp(6), dp(4));
        titleLine.addView(text(sub.title, 13f, WHITE, semibold, 3));
        PlayerMenuModel.SubtitleItem item = sub.item;
        if (item != null && !item.kindBadgeLabel.isEmpty()) {
            titleLine.addView(pill(item.kindBadgeLabel, kindColors(item.kind), 10.5f, medium));
        }
        if (item != null && !item.formatBadge.isEmpty()) {
            TextView format = pill(item.formatBadge, BADGE_FORMAT, 10f, monoRegular);
            format.setPadding(dp(6), dp(2), dp(6), dp(2));
            titleLine.addView(format);
        }
        texts.addView(titleLine, matchWidth());
        if (item != null && !item.detailLine.isEmpty()) {
            texts.addView(text(item.detailLine, 11.5f, SLATE_400, Typeface.DEFAULT, 3), topMargin(4));
        }
        row.addView(texts, weighted());
        if (sub.active) row.addView(check(), checkParams());
        int trackId = sub.trackId;
        row.setOnClickListener(v -> actions.selectSubtitleTrack(trackId));
        return row;
    }

    /** A tappable card of the panel's lists, outlined in orange when it is the active one. */
    private LinearLayout listRow(boolean active, int minHeightDp) {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(minHeightDp));
        row.setPadding(dp(14), dp(10), dp(14), dp(10));
        row.setBackground(surface(active ? CARD_ACTIVE : CARD, active ? ORANGE : BORDER, 12, true));
        row.setSelected(active);
        return row;
    }

    private View noMatch(String message, List<String> filters) {
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(14), dp(12), dp(14), dp(12));
        box.setBackground(surface(CARD, 0x14FFFFFF, 12, false));
        box.addView(text(message, 12f, SLATE_400, Typeface.DEFAULT, 3));
        TextView clear = text("Limpar filtros", 11.5f, ORANGE_400, semibold, 1);
        clear.setGravity(Gravity.CENTER_VERTICAL);
        clear.setMinHeight(dp(30));
        clear.setPadding(dp(10), dp(4), dp(10), dp(4));
        clear.setBackground(surface(0x1AF97316, 0x80F97316, 8, true));
        clear.setOnClickListener(v -> {
            filters.clear();
            actions.onMenuUiChanged();
        });
        box.addView(clear, topMargin(8));
        return box;
    }

    private View note(String message) {
        TextView note = text(message, 12f, SLATE_400, Typeface.DEFAULT, 3);
        note.setPadding(dp(14), dp(12), dp(14), dp(12));
        note.setBackground(surface(CARD, 0x12FFFFFF, 12, false));
        return note;
    }

    /** Android only: the LibVLC audio output, at the end of the Áudio tab. */
    private void addAudioOutputs(LinearLayout list, String[] ids, String[] labels, String active) {
        if (ids == null || labels == null || ids.length == 0) return;
        list.addView(line(0x1AFFFFFF), lineParams(4));
        list.addView(sectionLabel("SAÍDA DE ÁUDIO", 2));
        LinearLayout options = column(6);
        for (int i = 0; i < ids.length && i < labels.length; i++) {
            String id = ids[i];
            String label = labels[i];
            boolean on = id.equals(active);
            LinearLayout row = listRow(on, 40);
            row.setPadding(dp(12), dp(8), dp(12), dp(8));
            row.addView(text(label, 12.5f, on ? WHITE : SLATE_200, on ? semibold : medium, 1), weighted());
            if (on) row.addView(check(), checkParams());
            row.setOnClickListener(v -> actions.selectAudioOutput(id, label));
            options.addView(row);
        }
        list.addView(options);
    }

    /** Android only: a subtitle file from the phone, at the end of the Legendas tab. */
    private View localSubtitleButton() {
        LinearLayout button = new LinearLayout(activity);
        button.setOrientation(LinearLayout.HORIZONTAL);
        button.setGravity(Gravity.CENTER);
        button.setMinimumHeight(dp(38));
        button.setPadding(dp(12), dp(6), dp(12), dp(6));
        button.setBackground(surface(FOOTER_BUTTON, BUTTON_BORDER, 12, true));
        button.addView(icon(R.drawable.ic_menu_upload, ORANGE), new LinearLayout.LayoutParams(dp(14), dp(14)));
        LinearLayout.LayoutParams labelParams = wrap();
        labelParams.setMarginStart(dp(6));
        button.addView(text("Carregar legenda local (.srt / .vtt / .ass)", 12f, SLATE_200, medium, 2), labelParams);
        button.setOnClickListener(v -> actions.pickLocalSubtitle());
        return button;
    }

    private TextView sectionLabel(String value, int topPaddingDp) {
        TextView label = text(value.toUpperCase(PT_BR), 10.5f, SLATE_400, semibold, 1);
        label.setLetterSpacing(0.05f);
        label.setPadding(dp(2), dp(topPaddingDp), dp(2), 0);
        return label;
    }

    /** What a card, chip or track asks for when tapped. */
    private void run(PlayerMenuModel.Action action) {
        if (action == null) return;
        switch (action.kind) {
            case "audioTrack":
                actions.selectAudioTrack(action.trackId);
                break;
            case "subtitleTrack":
                actions.selectSubtitleTrack(action.trackId);
                break;
            case "server":
                actions.selectServer(action.serverNume);
                break;
            case "serverWithAudio":
                actions.selectServerWithAudio(action.serverNume, action.audioChipId, action.audioLanguageKey);
                break;
            default:
                break;
        }
    }

    /** Spaces inside a part don't break the line; " · " between parts can break after the dot. */
    private static String joinUnbroken(List<String> parts) {
        List<String> kept = new ArrayList<>(parts.size());
        for (String part : parts) kept.add(unbroken(part));
        return TextUtils.join(NO_BREAK + "· ", kept);
    }

    private static String unbroken(String value) {
        return value.replace(' ', NO_BREAK);
    }

    private void addSection(View section) {
        LinearLayout.LayoutParams params = matchWidth();
        if (items.getChildCount() > 0) params.topMargin = dp(10);
        items.addView(section, params);
    }

    private void appendStyled(SpannableStringBuilder builder, String value, int color, Typeface typeface) {
        int start = builder.length();
        builder.append(value);
        builder.setSpan(new ForegroundColorSpan(color), start, builder.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        // Before Android 9 a span can't take a Typeface: medium stands in for semibold, as in the constructor.
        Object font = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? new TypefaceSpan(typeface)
            : new TypefaceSpan("sans-serif-medium");
        builder.setSpan(font, start, builder.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
    }

    private View line(int color) {
        View line = new View(activity);
        line.setBackgroundColor(color);
        line.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return line;
    }

    private LinearLayout.LayoutParams lineParams(int topMarginDp) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, dp(1)));
        params.topMargin = dp(topMarginDp);
        return params;
    }

    private static Drawable oval(int color) {
        GradientDrawable oval = new GradientDrawable();
        oval.setShape(GradientDrawable.OVAL);
        oval.setColor(color);
        return oval;
    }

    private static int[] toneColors(String tone) {
        switch (tone == null ? "" : tone) {
            case "emerald":
                return TONE_EMERALD;
            case "sky":
                return TONE_SKY;
            case "amber":
                return TONE_AMBER;
            case "rose":
                return TONE_ROSE;
            case "violet":
                return TONE_VIOLET;
            default:
                return TONE_NEUTRAL;
        }
    }

    /** Subtitle kind badges: Placas / Sinais in emerald, SDH in amber, the rest in sky. */
    private static int[] kindColors(String kind) {
        if ("signs".equals(kind)) return TONE_EMERALD;
        if ("sdh".equals(kind)) return TONE_AMBER;
        return TONE_SKY;
    }

    /** The audio chips' dots (getDotToneClass): the -400 colors. */
    private static int dotColor(String tone) {
        switch (tone == null ? "" : tone) {
            case "emerald":
                return 0xFF34D399;
            case "sky":
                return SKY_400;
            case "amber":
                return 0xFFFBBF24;
            case "rose":
                return 0xFFFB7185;
            case "violet":
                return 0xFFA78BFA;
            default:
                return SLATE_400;
        }
    }

    private LinearLayout optionRow(boolean active, int minHeightDp, boolean pressable) {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(minHeightDp));
        row.setPadding(dp(12), dp(8), dp(12), dp(8));
        row.setBackground(surface(active ? CARD_ACTIVE : CARD, active ? ORANGE : BORDER, 12, pressable));
        return row;
    }

    private TextView pill(String value, int[] colors, float sizeSp, Typeface typeface) {
        TextView pill = text(value == null ? "" : value, sizeSp, colors[0], typeface, 1);
        pill.setBackground(surface(colors[2], colors[1], 6, false));
        pill.setPadding(dp(8), dp(2), dp(8), dp(2));
        pill.setGravity(Gravity.CENTER);
        return pill;
    }

    private TextView badge(String value, int[] colors) {
        TextView badge = text(value, 10f, colors[0], semibold, 1);
        badge.setBackground(surface(colors[2], colors[1], 6, false));
        badge.setPadding(dp(6), dp(2), dp(6), dp(2));
        return badge;
    }

    private TextView text(CharSequence value, float sizeSp, int color, Typeface typeface, int maxLines) {
        TextView view = new TextView(activity);
        view.setText(value);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp);
        view.setTextColor(color);
        view.setTypeface(typeface);
        view.setIncludeFontPadding(false);
        view.setMaxLines(maxLines);
        view.setEllipsize(TextUtils.TruncateAt.END);
        return view;
    }

    private ImageView icon(int drawable, int color) {
        ImageView image = new ImageView(activity);
        image.setImageResource(drawable);
        image.setImageTintList(ColorStateList.valueOf(color));
        image.setScaleType(ImageView.ScaleType.FIT_CENTER);
        image.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return image;
    }

    private ImageView check() {
        return icon(R.drawable.ic_menu_check, ORANGE);
    }

    private LinearLayout.LayoutParams checkParams() {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(dp(16), dp(16));
        params.setMarginStart(dp(10));
        return params;
    }

    /** Vertical list with gapDp between its children. */
    private LinearLayout column(int gapDp) {
        LinearLayout column = new LinearLayout(activity);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setDividerDrawable(gap(gapDp));
        column.setShowDividers(LinearLayout.SHOW_DIVIDER_MIDDLE);
        column.setLayoutParams(matchWidth());
        return column;
    }

    /** Horizontal line with gapDp between its children. */
    private LinearLayout row(int gapDp) {
        LinearLayout row = new LinearLayout(activity);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setDividerDrawable(gap(gapDp));
        row.setShowDividers(LinearLayout.SHOW_DIVIDER_MIDDLE);
        row.setLayoutParams(matchWidth());
        return row;
    }

    private Drawable gap(int sizeDp) {
        GradientDrawable gap = new GradientDrawable();
        gap.setColor(Color.TRANSPARENT);
        gap.setSize(dp(sizeDp), dp(sizeDp));
        return gap;
    }

    /** Rounded surface with a 1 dp border (none when stroke is 0) and, if pressable, a ripple. */
    private Drawable surface(int fill, int stroke, int radiusDp, boolean pressable) {
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(radiusDp));
        shape.setColor(fill);
        if (stroke != 0) shape.setStroke(Math.max(1, dp(1)), stroke);
        if (!pressable) return shape;
        GradientDrawable mask = new GradientDrawable();
        mask.setCornerRadius(dp(radiusDp));
        mask.setColor(Color.WHITE);
        return new RippleDrawable(ColorStateList.valueOf(PRESSED), shape, mask);
    }

    private static int[] audioColors(String tone) {
        if ("emerald".equals(tone)) return AUDIO_EMERALD;
        if ("sky".equals(tone)) return AUDIO_SKY;
        if ("amber".equals(tone)) return AUDIO_AMBER;
        return AUDIO_NEUTRAL;
    }

    private LinearLayout.LayoutParams topMargin(int marginDp) {
        LinearLayout.LayoutParams params = wrap();
        params.topMargin = dp(marginDp);
        return params;
    }

    private LinearLayout.LayoutParams matchWidthTop(int marginDp) {
        LinearLayout.LayoutParams params = matchWidth();
        params.topMargin = dp(marginDp);
        return params;
    }

    /** An equal share of a row, as tall as the row (the header's tabs). */
    private static LinearLayout.LayoutParams weighted() {
        return new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
    }

    /** Horizontal flex spacer with 0px height so plain View never inflates to parent AT_MOST height. */
    private static LinearLayout.LayoutParams spacer() {
        return new LinearLayout.LayoutParams(0, 0, 1f);
    }

    private static LinearLayout.LayoutParams wrap() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    private static LinearLayout.LayoutParams matchWidth() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    private int dp(float value) {
        return Math.round(value * density);
    }
}
