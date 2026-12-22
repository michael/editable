/**
 * The application's document model: node types, properties, marks, and defaults.
 * Keep content-shape decisions here so the session and components share one schema.
 */
import { code_language_ids } from './code_languages.js';
import { define_document_schema, type NodeMap } from 'svedit';

/** Default values for media node properties (image and video). */
export const MEDIA_DEFAULTS = {
	src: '',
	mime_type: '',
	width: 0,
	height: 0,
	alt: '',
	scale: 1.0,
	focal_point_x: 0.5,
	focal_point_y: 0.5,
	object_fit: 'contain'
};

const ALL_MARKS = ['strong', 'emphasis', 'strikethrough', 'code', 'highlight', 'link'];
// Text inside a link, such as a linked card's title, can't hold a link of its own.
const STYLE_MARKS = ['strong', 'emphasis', 'strikethrough', 'code', 'highlight'];
const NO_MARKS = [];
const TEXT_NODE_TYPES = [
	'paragraph_sm',
	'paragraph',
	'paragraph_lg',
	'paragraph_xl',
	'heading_1_xl',
	'heading_1',
	'heading_2',
	'heading_3',
	'heading_4',
	'eyebrow'
];
const RICH_CONTENT_NODE_TYPES = [...TEXT_NODE_TYPES, 'list', 'supporting_media', 'button_group'];
const RICH_CONTENT_NODE_TYPES_WITHOUT_HEADINGS = [
	'paragraph_sm',
	'paragraph',
	'paragraph_lg',
	'paragraph_xl',
	'list',
	'supporting_media',
	'button_group'
];
// What a page is made of. Tabs hold the same blocks, but no tabs or sections of their own.
const BLOCK_NODE_TYPES = [
	'prose',
	'prose_grid',
	'figure',
	'captioned_figure',
	'gallery',
	'feature',
	'double_feature',
	'titled_gallery',
	'descriptive_gallery',
	'listing',
	'descriptive_listing',
	'accordion',
	'code_block'
];

export const document_schema = define_document_schema({
	page: {
		kind: 'document',
		properties: {
			title: {
				type: 'text',
				mark_types: [],
				allow_newlines: false
			},
			description: {
				type: 'text',
				mark_types: [],
				allow_newlines: true
			},
			image: {
				type: 'node',
				node_types: ['image'],
				default_node_type: 'image'
			},
			body: {
				type: 'node_array',
				node_types: [...BLOCK_NODE_TYPES, 'tabs'],
				mark_types: ['section'],
				default_node_type: 'prose'
			},
			banner: {
				type: 'node',
				node_types: ['banner'],
				default_node_type: 'banner'
			},
			nav: {
				type: 'node',
				node_types: ['nav'],
				default_node_type: 'nav'
			},
			footer: {
				type: 'node',
				node_types: ['footer'],
				default_node_type: 'footer'
			}
		}
	},
	// Site-wide announcement above the nav, hidden in view mode while its text is empty.
	banner: {
		kind: 'block',
		properties: {
			content: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: false
			}
		}
	},
	footer: {
		kind: 'block',
		properties: {
			body: {
				type: 'node_array',
				node_types: RICH_CONTENT_NODE_TYPES,
				default_node_type: 'paragraph'
			},
			footer_link_columns: {
				type: 'node_array',
				node_types: ['footer_link_column'],
				default_node_type: 'footer_link_column'
			}
		}
	},
	footer_link_column: {
		kind: 'block',
		properties: {
			items: {
				type: 'node_array',
				node_types: ['footer_link_category', 'footer_link'],
				default_node_type: 'footer_link'
			}
		}
	},
	footer_link_category: {
		kind: 'block',
		properties: {
			title: {
				type: 'text',
				mark_types: [],
				allow_newlines: false
			}
		}
	},
	footer_link: {
		kind: 'block',
		properties: {
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			label: {
				type: 'text',
				mark_types: [],
				allow_newlines: false
			}
		}
	},
	nav: {
		kind: 'block',
		properties: {
			start_items: {
				type: 'node_array',
				node_types: ['nav_media', 'nav_link', 'nav_button'],
				default_node_type: 'nav_media'
			},
			middle_items: {
				type: 'node_array',
				node_types: ['nav_link', 'nav_button', 'nav_media'],
				default_node_type: 'nav_link'
			},
			end_items: {
				type: 'node_array',
				node_types: ['nav_link', 'nav_button', 'nav_media'],
				default_node_type: 'nav_button'
			},
			// The site's favicon, a square image, kept with the nav as it is shared by every page.
			favicon: {
				type: 'node',
				node_types: ['image'],
				default_node_type: 'image'
			}
		}
	},
	nav_link: {
		kind: 'block',
		properties: {
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			label: {
				type: 'text',
				mark_types: [],
				allow_newlines: false
			}
		}
	},
	nav_button: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: ['primary', 'primary-accent', 'secondary'],
				default: 'primary'
			},
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			label: {
				type: 'text',
				mark_types: [],
				allow_newlines: false
			}
		}
	},
	nav_media: {
		kind: 'block',
		properties: {
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			media: {
				type: 'node',
				node_types: ['image', 'video'],
				default_node_type: 'image'
			}
		}
	},

	button: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: [
					'primary',
					'primary-accent',
					'secondary',
					'link',
					'primary-small',
					'primary-accent-small',
					'secondary-small',
					'link-small'
				],
				default: 'primary'
			},
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			label: {
				type: 'text',
				mark_types: [],
				allow_newlines: false
			}
		}
	},
	// A linked image sized like a button, such as a social media icon or an app store badge.
	media_button: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: ['regular', 'small', 'tiny'],
				default: 'regular'
			},
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			media: {
				type: 'node',
				node_types: ['image', 'video'],
				default_node_type: 'image'
			}
		}
	},
	button_group: {
		kind: 'block',
		properties: {
			// Spacing between buttons
			layout: {
				type: 'string',
				values: ['tight', 'regular', 'loose'],
				default: 'regular'
			},
			buttons: {
				type: 'node_array',
				node_types: ['button', 'media_button'],
				default_node_type: 'button'
			}
		}
	},
	prose_grid: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: [
					'plain',
					'plain-centered-text',
					'outlined',
					'outlined-centered-text',
					'boxed',
					'boxed-centered-text',
					'boxed-accent',
					'boxed-accent-centered-text'
				],
				default: 'plain'
			},
			items: {
				type: 'node_array',
				node_types: ['prose_grid_item'],
				default_node_type: 'prose_grid_item'
			}
		}
	},
	prose_grid_item: {
		kind: 'block',
		properties: {
			body: {
				type: 'node_array',
				node_types: RICH_CONTENT_NODE_TYPES,
				default_node_type: 'paragraph'
			}
		}
	},
	prose: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: [
					'narrow-left',
					'narrow-center',
					'narrow-right',
					'narrow-centered-text',
					'wide-left',
					'wide-centered-text'
				],
				default: 'narrow-left'
			},
			body: {
				type: 'node_array',
				node_types: RICH_CONTENT_NODE_TYPES,
				default_node_type: 'paragraph'
			}
		}
	},
	code_block: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: ['narrow-left', 'narrow-center', 'narrow-right', 'wide'],
				default: 'narrow-left'
			},
			language: { type: 'string', values: code_language_ids, default: 'plain' },
			wrap_lines: { type: 'boolean', default: false },
			content: {
				type: 'text',
				mark_types: NO_MARKS,
				allow_newlines: true
			}
		}
	},
	paragraph: {
		kind: 'text',
		properties: {
			layout: { type: 'string', values: ['regular', 'muted'], default: 'regular' },
			content: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: true
			}
		}
	},
	paragraph_sm: {
		kind: 'text',
		properties: {
			layout: { type: 'string', values: ['regular', 'muted'], default: 'regular' },
			content: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: true
			}
		}
	},
	paragraph_lg: {
		kind: 'text',
		properties: {
			layout: { type: 'string', values: ['regular', 'muted'], default: 'regular' },
			content: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: true
			}
		}
	},
	paragraph_xl: {
		kind: 'text',
		properties: {
			layout: { type: 'string', values: ['regular', 'muted'], default: 'regular' },
			content: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: true
			}
		}
	},

	heading_1_xl: {
		kind: 'text',
		properties: {
			layout: { type: 'string', values: ['regular', 'muted'], default: 'regular' },
			content: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: true
			}
		}
	},
	heading_1: {
		kind: 'text',
		properties: {
			layout: { type: 'string', values: ['regular', 'muted'], default: 'regular' },
			content: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: true
			}
		}
	},

	heading_2: {
		kind: 'text',
		properties: {
			layout: { type: 'string', values: ['regular', 'muted'], default: 'regular' },
			content: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: true
			}
		}
	},
	heading_3: {
		kind: 'text',
		properties: {
			layout: { type: 'string', values: ['regular', 'muted'], default: 'regular' },
			content: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: true
			}
		}
	},
	heading_4: {
		kind: 'text',
		properties: {
			layout: { type: 'string', values: ['regular', 'muted'], default: 'regular' },
			content: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: true
			}
		}
	},
	// A short label above a heading. Same shape as the text family, so text can cycle into it.
	eyebrow: {
		kind: 'text',
		properties: {
			layout: { type: 'string', values: ['regular', 'muted'], default: 'regular' },
			content: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: true
			}
		}
	},
	list_item: {
		kind: 'text',
		properties: {
			content: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: true
			}
		}
	},
	list: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: ['square', 'check', 'decimal', 'lower-alpha'],
				default: 'square'
			},
			list_items: {
				type: 'node_array',
				node_types: ['list_item'],
				default_node_type: 'list_item'
			}
		}
	},
	image: {
		kind: 'block',
		properties: {
			src: { type: 'string' },
			mime_type: { type: 'string' },
			width: { type: 'integer' },
			height: { type: 'integer' },
			alt: { type: 'string' },
			focal_point_x: { type: 'number', default: MEDIA_DEFAULTS.focal_point_x },
			focal_point_y: { type: 'number', default: MEDIA_DEFAULTS.focal_point_y },
			scale: { type: 'number', default: MEDIA_DEFAULTS.scale },
			object_fit: { type: 'string', default: MEDIA_DEFAULTS.object_fit }
		}
	},
	video: {
		kind: 'block',
		properties: {
			src: { type: 'string' },
			mime_type: { type: 'string' },
			width: { type: 'integer' },
			height: { type: 'integer' },
			alt: { type: 'string' },
			focal_point_x: { type: 'number', default: MEDIA_DEFAULTS.focal_point_x },
			focal_point_y: { type: 'number', default: MEDIA_DEFAULTS.focal_point_y },
			scale: { type: 'number', default: MEDIA_DEFAULTS.scale },
			object_fit: { type: 'string', default: MEDIA_DEFAULTS.object_fit },
			// Plays when asked to, with sound and the browser's controls, instead of looping silently
			show_controls: { type: 'boolean', default: false }
		}
	},
	figure: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: ['wide', 'narrow-left', 'narrow-center', 'narrow-right', 'flush', 'full-bleed'],
				default: 'wide'
			},
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			media: {
				type: 'node',
				node_types: ['image', 'video'],
				default_node_type: 'image'
			}
		}
	},
	captioned_figure: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: ['caption-below', 'caption-right', 'caption-left'],
				default: 'caption-below'
			},
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			media: {
				type: 'node',
				node_types: ['image', 'video'],
				default_node_type: 'image'
			},
			caption: {
				type: 'text',
				mark_types: ALL_MARKS,
				allow_newlines: true
			}
		}
	},
	supporting_media: {
		kind: 'block',
		properties: {
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			media_max_width: { type: 'integer', default: 0 },
			media_aspect_ratio: { type: 'number', default: 0 },
			media: {
				type: 'node',
				node_types: ['image', 'video'],
				default_node_type: 'image'
			}
		}
	},
	gallery: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: [
					'mixed',
					'alternating',
					'portraits',
					'squares-2-columns',
					'squares-3-columns',
					'squares',
					'landscapes',
					'compact-landscapes',
					'carousel-1-column'
				],
				default: 'mixed'
			},
			gallery_items: {
				type: 'node_array',
				node_types: ['gallery_item']
			}
		}
	},
	gallery_item: {
		kind: 'block',
		properties: {
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			media: {
				type: 'node',
				node_types: ['image', 'video'],
				default_node_type: 'image'
			}
		}
	},
	titled_gallery: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: [
					'cards-3-columns',
					'outlined-3-columns',
					'cards-2-columns',
					'outlined-2-columns',
					'boxed-3-columns',
					'boxed-2-columns',
					'compact',
					'carousel-3-columns',
					'carousel-2-columns',
					'carousel-compact'
				],
				default: 'cards-3-columns'
			},
			items: {
				type: 'node_array',
				node_types: ['titled_gallery_item']
			}
		}
	},
	titled_gallery_item: {
		kind: 'block',
		properties: {
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			media: {
				type: 'node',
				node_types: ['image', 'video'],
				default_node_type: 'image'
			},
			title: {
				type: 'text',
				mark_types: STYLE_MARKS,
				allow_newlines: false
			}
		}
	},
	descriptive_gallery: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: [
					'cards-3-columns',
					'outlined-3-columns',
					'natural-3-columns',
					'cards-2-columns',
					'outlined-2-columns',
					'boxed-3-columns',
					'boxed-2-columns',
					'staggered',
					'compact',
					'carousel-3-columns',
					'carousel-2-columns',
					'carousel-compact'
				],
				default: 'cards-3-columns'
			},
			items: {
				type: 'node_array',
				node_types: ['descriptive_gallery_item']
			}
		}
	},
	descriptive_gallery_item: {
		kind: 'block',
		properties: {
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			media: {
				type: 'node',
				node_types: ['image', 'video'],
				default_node_type: 'image'
			},
			title: {
				type: 'text',
				mark_types: STYLE_MARKS,
				allow_newlines: false
			},
			description: {
				type: 'text',
				mark_types: STYLE_MARKS,
				allow_newlines: true
			}
		}
	},
	listing: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: ['narrow-left', 'narrow-center', 'narrow-right', 'full-width', 'two-columns'],
				default: 'narrow-left'
			},
			items: {
				type: 'node_array',
				node_types: ['listing_item']
			}
		}
	},
	listing_item: {
		kind: 'block',
		properties: {
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			title: {
				type: 'text',
				mark_types: STYLE_MARKS,
				allow_newlines: false
			},
			meta: {
				type: 'text',
				mark_types: STYLE_MARKS,
				allow_newlines: false
			}
		}
	},
	// Pages within a page: each tab has a body like the page's, and one of them shows at a time.
	tabs: {
		kind: 'block',
		properties: {
			items: {
				type: 'node_array',
				node_types: ['tab'],
				default_node_type: 'tab'
			}
		}
	},
	tab: {
		kind: 'block',
		properties: {
			label: {
				type: 'text',
				mark_types: [],
				allow_newlines: false
			},
			body: {
				type: 'node_array',
				node_types: BLOCK_NODE_TYPES,
				mark_types: [],
				default_node_type: 'prose'
			}
		}
	},
	descriptive_listing: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: ['narrow-left', 'narrow-center', 'narrow-right', 'full-width', 'two-columns'],
				default: 'narrow-left'
			},
			items: {
				type: 'node_array',
				node_types: ['descriptive_listing_item']
			}
		}
	},
	descriptive_listing_item: {
		kind: 'block',
		properties: {
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			title: {
				type: 'text',
				mark_types: STYLE_MARKS,
				allow_newlines: false
			},
			description: {
				type: 'text',
				mark_types: STYLE_MARKS,
				allow_newlines: true
			},
			meta: {
				type: 'text',
				mark_types: STYLE_MARKS,
				allow_newlines: false
			}
		}
	},
	accordion: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: ['narrow-left', 'narrow-center', 'narrow-right', 'full-width', 'two-columns'],
				default: 'narrow-left'
			},
			items: {
				type: 'node_array',
				node_types: ['accordion_item']
			}
		}
	},
	accordion_item: {
		kind: 'block',
		properties: {
			title: {
				type: 'text',
				mark_types: STYLE_MARKS,
				allow_newlines: false
			},
			body: {
				type: 'node_array',
				node_types: RICH_CONTENT_NODE_TYPES_WITHOUT_HEADINGS,
				default_node_type: 'paragraph'
			}
		}
	},
	feature: {
		kind: 'block',
		properties: {
			layout: {
				type: 'string',
				values: [
					'image-right',
					'image-left',
					'outlined-image-right',
					'outlined-image-left',
					'boxed-image-right',
					'boxed-image-left'
				],
				default: 'image-right'
			},
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			media: {
				type: 'node',
				node_types: ['image', 'video'],
				default_node_type: 'image'
			},
			body: {
				type: 'node_array',
				node_types: RICH_CONTENT_NODE_TYPES,
				default_node_type: 'paragraph'
			}
		}
	},
	// Exactly two features side by side, each with its media above its body.
	double_feature: {
		kind: 'block',
		properties: {
			layout: { type: 'string', values: ['plain', 'outlined', 'boxed'], default: 'plain' },
			start: {
				type: 'node',
				node_types: ['double_feature_item'],
				default_node_type: 'double_feature_item'
			},
			end: {
				type: 'node',
				node_types: ['double_feature_item'],
				default_node_type: 'double_feature_item'
			}
		}
	},
	double_feature_item: {
		kind: 'block',
		properties: {
			href: { type: 'string' },
			target: { type: 'string', default: '_self' },
			media: {
				type: 'node',
				node_types: ['image', 'video'],
				default_node_type: 'image'
			},
			body: {
				type: 'node_array',
				node_types: RICH_CONTENT_NODE_TYPES,
				default_node_type: 'paragraph'
			}
		}
	},

	link: {
		kind: 'mark',
		properties: {
			href: { type: 'string' },
			target: { type: 'string', default: '_self' }
		}
	},
	strong: {
		kind: 'mark',
		properties: {}
	},
	emphasis: {
		kind: 'mark',
		properties: {}
	},
	strikethrough: {
		kind: 'mark',
		properties: {}
	},
	code: {
		kind: 'mark',
		properties: {}
	},
	highlight: {
		kind: 'mark',
		properties: {}
	},
	section: {
		kind: 'mark',
		properties: {
			// Color sets are defined in app.css; color set 1 is the page's own.
			colorset: {
				type: 'string',
				values: ['colorset-1', 'colorset-2', 'colorset-3'],
				default: 'colorset-1'
			}
		}
	}
});

/**
 * Map from node type name to its schema-derived runtime shape,
 * e.g. `Nodes['paragraph']` — gives property autocomplete in components.
 */
export type Nodes = NodeMap<typeof document_schema>;
