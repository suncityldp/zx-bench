import java.io.File;
import javax.xml.XMLConstants;
import javax.xml.transform.stream.StreamSource;
import javax.xml.validation.Schema;
import javax.xml.validation.SchemaFactory;
import javax.xml.validation.Validator;
import org.xml.sax.SAXException;

class BookXsdProbe {
    static String quote(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 32) b.append(String.format("\\u%04x", (int)c));
            else b.append(c);
        }
        return b.append('"').toString();
    }
    public static void main(String[] args) throws Exception {
        SchemaFactory factory = SchemaFactory.newInstance(XMLConstants.W3C_XML_SCHEMA_NS_URI);
        factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        factory.setProperty(XMLConstants.ACCESS_EXTERNAL_DTD, "");
        factory.setProperty(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
        Schema schema;
        try { schema = factory.newSchema(new File("/workspace/candidate.xsd")); }
        catch (SAXException error) {
            System.out.println("{\"schemaCompiled\":false,\"compileError\":"+quote(error.getMessage())+"}");
            return;
        }
        int count = Integer.parseInt(args[0]);
        StringBuilder b = new StringBuilder("{\"schemaCompiled\":true,\"javaRuntime\":");
        b.append(quote(System.getProperty("java.runtime.version")));
        b.append(",\"schemaFactory\":").append(quote(factory.getClass().getName()));
        b.append(",\"observations\":[");
        for (int i = 0; i < count; i++) {
            if (i > 0) b.append(',');
            Validator validator = schema.newValidator();
            validator.setProperty(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            validator.setProperty(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            boolean valid = true;
            String errorText = "";
            try { validator.validate(new StreamSource(new File("/workspace/case-"+i+".xml"))); }
            catch (SAXException error) { valid = false; errorText = error.getMessage(); }
            b.append("{\"index\":").append(i).append(",\"valid\":").append(valid);
            b.append(",\"error\":").append(quote(errorText)).append('}');
        }
        System.out.println(b.append("]}"));
    }
}
