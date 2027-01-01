import Page from './components/Page.svelte';
import Banner from './components/Banner.svelte';
import Nav from './components/Nav.svelte';
import NavLink from './components/NavLink.svelte';
import NavButton from './components/NavButton.svelte';
import NavMedia from './components/NavMedia.svelte';
import Footer from './components/Footer.svelte';
import FooterLinkColumn from './components/FooterLinkColumn.svelte';
import FooterLinkCategory from './components/FooterLinkCategory.svelte';
import FooterLink from './components/FooterLink.svelte';
import Prose from './components/Prose.svelte';
import ProseGrid from './components/ProseGrid.svelte';
import ProseGridItem from './components/ProseGridItem.svelte';
import CodeBlock from './components/CodeBlock.svelte';
import Paragraph from './components/Paragraph.svelte';
import ParagraphLG from './components/ParagraphLG.svelte';
import ParagraphXL from './components/ParagraphXL.svelte';
import ParagraphSM from './components/ParagraphSM.svelte';
import Heading1XL from './components/Heading1XL.svelte';
import Heading1 from './components/Heading1.svelte';
import Heading2 from './components/Heading2.svelte';
import Heading3 from './components/Heading3.svelte';
import Heading4 from './components/Heading4.svelte';
import Eyebrow from './components/Eyebrow.svelte';
import List from './components/List.svelte';
import ListItem from './components/ListItem.svelte';
import Gallery from './components/Gallery.svelte';
import GalleryItem from './components/GalleryItem.svelte';
import DescriptiveGallery from './components/DescriptiveGallery.svelte';
import DescriptiveGalleryItem from './components/DescriptiveGalleryItem.svelte';
import TitledGallery from './components/TitledGallery.svelte';
import TitledGalleryItem from './components/TitledGalleryItem.svelte';
import Listing from './components/Listing.svelte';
import ListingItem from './components/ListingItem.svelte';
import Tabs from './components/Tabs.svelte';
import Tab from './components/Tab.svelte';
import DescriptiveListing from './components/DescriptiveListing.svelte';
import DescriptiveListingItem from './components/DescriptiveListingItem.svelte';
import Accordion from './components/Accordion.svelte';
import AccordionItem from './components/AccordionItem.svelte';
import Figure from './components/Figure.svelte';
import CaptionedFigure from './components/CaptionedFigure.svelte';
import SupportingMedia from './components/SupportingMedia.svelte';
import Feature from './components/Feature.svelte';
import DoubleFeature from './components/DoubleFeature.svelte';
import DoubleFeatureItem from './components/DoubleFeatureItem.svelte';
import Button from './components/Button.svelte';
import ButtonGroup from './components/ButtonGroup.svelte';
import MediaButton from './components/MediaButton.svelte';
import Image from './components/Image.svelte';
import Video from './components/Video.svelte';
import Strong from './components/Strong.svelte';
import Emphasis from './components/Emphasis.svelte';
import Strikethrough from './components/Strikethrough.svelte';
import Code from './components/Code.svelte';
import Highlight from './components/Highlight.svelte';
import Link from './components/Link.svelte';
import Section from './components/Section.svelte';

/**
 * The component of each node type, the same for viewing and editing. Apart from
 * document_config.ts, so that visitors do not load the editor with it.
 */
export const node_components = {
	page: Page,
	banner: Banner,
	nav: Nav,
	nav_link: NavLink,
	nav_button: NavButton,
	nav_media: NavMedia,
	footer: Footer,
	footer_link_column: FooterLinkColumn,
	footer_link_category: FooterLinkCategory,
	footer_link: FooterLink,
	button: Button,
	button_group: ButtonGroup,
	media_button: MediaButton,
	prose: Prose,
	prose_grid: ProseGrid,
	prose_grid_item: ProseGridItem,
	code_block: CodeBlock,
	paragraph: Paragraph,
	paragraph_lg: ParagraphLG,
	paragraph_xl: ParagraphXL,
	paragraph_sm: ParagraphSM,
	heading_1_xl: Heading1XL,
	heading_1: Heading1,
	heading_2: Heading2,
	heading_3: Heading3,
	heading_4: Heading4,
	eyebrow: Eyebrow,
	list: List,
	list_item: ListItem,
	image: Image,
	video: Video,
	figure: Figure,
	captioned_figure: CaptionedFigure,
	supporting_media: SupportingMedia,
	feature: Feature,
	double_feature: DoubleFeature,
	double_feature_item: DoubleFeatureItem,
	gallery: Gallery,
	gallery_item: GalleryItem,
	titled_gallery: TitledGallery,
	titled_gallery_item: TitledGalleryItem,
	descriptive_gallery: DescriptiveGallery,
	descriptive_gallery_item: DescriptiveGalleryItem,
	listing: Listing,
	listing_item: ListingItem,
	tabs: Tabs,
	tab: Tab,
	descriptive_listing: DescriptiveListing,
	descriptive_listing_item: DescriptiveListingItem,
	accordion: Accordion,
	accordion_item: AccordionItem,
	strong: Strong,
	emphasis: Emphasis,
	strikethrough: Strikethrough,
	code: Code,
	highlight: Highlight,
	link: Link,
	section: Section
};
